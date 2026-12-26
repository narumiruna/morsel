package share

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/narumiruna/morsel/packages/server/internal/storage"
)

var (
	ErrSessionChanged       = errors.New("browser authorization changed")
	ErrVerificationRequired = errors.New("fresh passkey verification required")
	ErrTokenCollision       = errors.New("token hash collision")
	ErrNotFound             = errors.New("share not found")
	ErrExpired              = errors.New("share expired")
	ErrRevoked              = errors.New("share revoked")
	ErrViewLimitExhausted   = errors.New("share view limit exhausted")
)

type PreviewMetadata struct {
	Title       string
	Description string
	Image       string
	Locale      string
}

const (
	FormatMarkdown = "markdown"
	FormatHTML     = "html"
)

type Share struct {
	Format              string
	ID                  uuid.UUID
	Content             string
	CreatedAt           time.Time
	ExpiresAt           *time.Time
	MaxViews            *int64
	ViewCount           int64
	ViewsRemaining      *int64
	RevokedAt           *time.Time
	Preview             *PreviewMetadata
	TelegramInstantView bool
}

// ConfirmSession repeats browser authorization in the insert transaction
// after any object upload. Bearer writes do not have a browser session.
type ConfirmSession func(pgx.Tx) error

type CreateParams struct {
	ConfirmSession      ConfirmSession
	Format              string
	AccountID           uuid.UUID
	ID                  uuid.UUID
	TokenHash           [32]byte
	LinkToken           string
	Content             string
	ExpiresIn           *int64
	MaxViews            *int64
	Preview             *PreviewMetadata
	TelegramInstantView bool
}

type Repository interface {
	Create(context.Context, CreateParams) (Share, error)
	Consume(context.Context, [32]byte) (Share, error)
	Preview(context.Context, [32]byte) (Share, error)
	Revoke(context.Context, uuid.UUID, uuid.UUID) (bool, error)
	Ping(context.Context) error
}

type PostgresRepository struct {
	pool    *pgxpool.Pool
	storage *storage.Store
}

func (r *PostgresRepository) SetStorage(store *storage.Store) { r.storage = store }

func NewPostgresRepository(pool *pgxpool.Pool) *PostgresRepository {
	return &PostgresRepository{pool: pool}
}

func (r *PostgresRepository) Ping(ctx context.Context) error {
	return r.pool.Ping(ctx)
}

func (r *PostgresRepository) Create(ctx context.Context, p CreateParams) (Share, error) {
	if p.AccountID == uuid.Nil {
		return Share{}, errors.New("share account is required")
	}
	if p.Format == "" {
		p.Format = FormatMarkdown
	}
	obj, client, err := r.upload(ctx, p)
	if err != nil {
		return Share{}, err
	}
	var body *string
	if client == nil {
		body = &p.Content
	}
	const query = `
		INSERT INTO shares (id, token_hash, content, expires_at, max_views, preview_title, preview_description,
			preview_image, preview_locale, telegram_instant_view, admin_label, link_token, account_id,
			storage_id, object_id, object_size, object_sha256, format)
		VALUES ($1, $2, $3,
			CASE WHEN $4::bigint IS NULL THEN NULL ELSE statement_timestamp() + make_interval(secs => $4::double precision) END,
			$5, $6, $7, $8, $9, $10, $11, NULLIF($12, ''), $13, $14, $15, $16, $17, $18)
		RETURNING id, created_at, expires_at, max_views, view_count, revoked_at,
			preview_title, preview_description, preview_image, preview_locale, telegram_instant_view`
	var previewTitle, previewDescription, previewImage, previewLocale *string
	if p.Preview != nil {
		previewTitle = &p.Preview.Title
		previewDescription = &p.Preview.Description
		if p.Preview.Image != "" {
			previewImage = &p.Preview.Image
		}
		if p.Preview.Locale != "" {
			previewLocale = &p.Preview.Locale
		}
	}
	var result Share
	result.Content = p.Content
	result.Format = p.Format
	label := p.label(previewTitle)
	attempted := false
	insert := func(db queryRower) error {
		attempted = true
		return db.QueryRow(ctx, query, p.ID, p.TokenHash[:], body, p.ExpiresIn, p.MaxViews,
			previewTitle, previewDescription, previewImage, previewLocale, p.TelegramInstantView, label, p.LinkToken, p.AccountID,
			obj.location, obj.id, obj.size, obj.digest, p.Format).Scan(
			&result.ID, &result.CreatedAt, &result.ExpiresAt, &result.MaxViews,
			&result.ViewCount, &result.RevokedAt, &previewTitle, &previewDescription, &previewImage, &previewLocale,
			&result.TelegramInstantView,
		)
	}
	if p.ConfirmSession == nil {
		err = insert(r.pool)
	} else {
		err = pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
			if err := p.ConfirmSession(tx); err != nil {
				return err
			}
			return insert(tx)
		})
	}
	if err != nil {
		var pgErr *pgconn.PgError
		// An ambiguous transport error may mean the insert committed. Never
		// delete a potentially referenced object in that case.
		rejected := errors.As(err, &pgErr)
		if client != nil && (!attempted || rejected) {
			_ = storage.Delete(ctx, client, obj.key())
		}
		if rejected && pgErr.Code == "23505" && pgErr.ConstraintName == "shares_token_hash_key" {
			return Share{}, ErrTokenCollision
		}
		return Share{}, fmt.Errorf("insert share: %w", err)
	}
	result.Preview = previewMetadata(previewTitle, previewDescription, previewImage, previewLocale)
	return result, nil
}

func (r *PostgresRepository) Consume(ctx context.Context, tokenHash [32]byte) (Share, error) {
	// Keep inline reads at one round trip. Never hold database locks over
	// cloud I/O, or charge a view before the entire body is verified.
	result, err := r.consume(ctx, tokenHash, nil)
	if !errors.Is(err, pgx.ErrNoRows) {
		return result, err
	}
	if r.storage == nil {
		return Share{}, r.diagnose(ctx, tokenHash)
	}
	var obj objectRef
	err = r.pool.QueryRow(ctx, `SELECT `+objectColumns+` FROM shares
		WHERE token_hash=$1 AND storage_id IS NOT NULL AND revoked_at IS NULL
		  AND (expires_at IS NULL OR expires_at > statement_timestamp())
		  AND (max_views IS NULL OR view_count < max_views)`, tokenHash[:]).
		Scan(&obj.owner, &obj.location, &obj.id, &obj.size, &obj.digest)
	if errors.Is(err, pgx.ErrNoRows) {
		return Share{}, r.diagnose(ctx, tokenHash)
	}
	if err != nil {
		return Share{}, fmt.Errorf("find share object: %w", err)
	}
	content, err := obj.read(ctx, r.storage)
	if err != nil {
		return Share{}, err
	}
	result, err = r.consume(ctx, tokenHash, obj.id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Share{}, r.diagnose(ctx, tokenHash)
	}
	if err != nil {
		return Share{}, err
	}
	result.Content = content
	return result, nil
}

func (r *PostgresRepository) consume(ctx context.Context, tokenHash [32]byte, objectID *uuid.UUID) (Share, error) {
	body := "content IS NOT NULL"
	args := []any{tokenHash[:]}
	if objectID != nil {
		body = "object_id = $2"
		args = append(args, objectID)
	}
	query := `
		UPDATE shares
		SET view_count = view_count + 1
		WHERE token_hash = $1 AND ` + body + `
		  AND revoked_at IS NULL
		  AND (expires_at IS NULL OR expires_at > statement_timestamp())
		  AND (max_views IS NULL OR view_count < max_views)
		RETURNING id, COALESCE(content, ''), created_at, expires_at, max_views, view_count,
			CASE WHEN max_views IS NULL THEN NULL ELSE max_views - view_count END, revoked_at, format`
	var result Share
	err := r.pool.QueryRow(ctx, query, args...).Scan(
		&result.ID, &result.Content, &result.CreatedAt, &result.ExpiresAt, &result.MaxViews,
		&result.ViewCount, &result.ViewsRemaining, &result.RevokedAt, &result.Format,
	)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return Share{}, fmt.Errorf("consume share: %w", err)
	}
	return result, err
}

func (r *PostgresRepository) Preview(ctx context.Context, tokenHash [32]byte) (Share, error) {
	const query = `
		SELECT id, CASE WHEN telegram_instant_view THEN COALESCE(content, '') ELSE '' END,
			preview_title, preview_description, preview_image, preview_locale, telegram_instant_view, ` + objectColumns + `
		FROM shares
		WHERE token_hash = $1
		  AND preview_title IS NOT NULL
		  AND preview_description IS NOT NULL
		  AND revoked_at IS NULL
		  AND (expires_at IS NULL OR expires_at > statement_timestamp())
		  AND (max_views IS NULL OR view_count < max_views)`
	var result Share
	var obj objectRef
	var previewTitle, previewDescription, previewImage, previewLocale *string
	if err := r.pool.QueryRow(ctx, query, tokenHash[:]).Scan(
		&result.ID, &result.Content, &previewTitle, &previewDescription, &previewImage, &previewLocale,
		&result.TelegramInstantView, &obj.owner, &obj.location, &obj.id, &obj.size, &obj.digest,
	); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Share{}, ErrNotFound
		}
		return Share{}, fmt.Errorf("preview share: %w", err)
	}
	if result.TelegramInstantView && obj.id != nil {
		content, err := obj.read(ctx, r.storage)
		if err != nil {
			return Share{}, err
		}
		// Instant View disallows expiration and view limits, but a concurrent
		// revocation during the fetch must still suppress the article.
		var available bool
		if err := r.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM shares
			WHERE token_hash=$1 AND object_id=$2 AND revoked_at IS NULL AND telegram_instant_view)`,
			tokenHash[:], obj.id).Scan(&available); err != nil || !available {
			return Share{}, ErrNotFound
		}
		result.Content = content
	}
	result.Preview = previewMetadata(previewTitle, previewDescription, previewImage, previewLocale)
	return result, nil
}

func previewMetadata(title, description, image, locale *string) *PreviewMetadata {
	if title == nil || description == nil {
		return nil
	}
	result := &PreviewMetadata{Title: *title, Description: *description}
	if image != nil {
		result.Image = *image
	}
	if locale != nil {
		result.Locale = *locale
	}
	return result
}

func (r *PostgresRepository) diagnose(ctx context.Context, tokenHash [32]byte) error {
	const query = `SELECT revoked_at IS NOT NULL,
		(expires_at IS NOT NULL AND expires_at <= statement_timestamp()),
		(max_views IS NOT NULL AND view_count >= max_views)
		FROM shares WHERE token_hash = $1`
	var revoked, expired, exhausted bool
	if err := r.pool.QueryRow(ctx, query, tokenHash[:]).Scan(&revoked, &expired, &exhausted); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		return fmt.Errorf("diagnose unavailable share: %w", err)
	}
	switch {
	case revoked:
		return ErrRevoked
	case expired:
		return ErrExpired
	case exhausted:
		return ErrViewLimitExhausted
	default:
		return errors.New("share became unavailable")
	}
}

func (r *PostgresRepository) Revoke(ctx context.Context, accountID, id uuid.UUID) (bool, error) {
	return revoke(ctx, r.pool, accountID, id)
}

type queryRower interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

func revoke(ctx context.Context, db queryRower, accountID, id uuid.UUID) (bool, error) {
	if accountID == uuid.Nil {
		return false, errors.New("share account is required")
	}
	const query = `UPDATE shares SET revoked_at = COALESCE(revoked_at, statement_timestamp())
		WHERE id = $1 AND account_id = $2 RETURNING revoked_at`
	var revokedAt time.Time
	if err := db.QueryRow(ctx, query, id, accountID).Scan(&revokedAt); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return false, nil
		}
		return false, fmt.Errorf("revoke share: %w", err)
	}
	return true, nil
}
