package api

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/narumiruna/morsel/packages/server/internal/share"
	"github.com/narumiruna/morsel/packages/server/internal/telemetry"
)

const (
	maxTokenAttempts           = 3
	maxPreviewTitleRunes       = 80
	maxPreviewDescriptionRunes = 200
	maxPreviewImageRunes       = 2048
)

var previewLocalePattern = regexp.MustCompile(`^[a-z]{2,3}_[A-Z]{2}$`)

type Service struct {
	repository       share.Repository
	tokens           share.TokenGenerator
	publicViewerURL  *url.URL
	maxDocumentBytes int64
	logger           *slog.Logger
}

func NewService(repository share.Repository, tokens share.TokenGenerator, publicViewerURL *url.URL, maxDocumentBytes int64, logger *slog.Logger) *Service {
	return &Service{
		repository: repository, tokens: tokens, publicViewerURL: publicViewerURL,
		maxDocumentBytes: maxDocumentBytes, logger: logger,
	}
}

func (h *Service) GetHealth(context.Context, GetHealthRequestObject) (GetHealthResponseObject, error) {
	return GetHealth200JSONResponse{Status: Ok}, nil
}

func (h *Service) GetReadiness(ctx context.Context, _ GetReadinessRequestObject) (GetReadinessResponseObject, error) {
	if err := h.repository.Ping(ctx); err != nil {
		h.logError(ctx, "readiness failed", err)
		return GetReadiness503JSONResponse{ServiceUnavailableJSONResponse: ServiceUnavailableJSONResponse(errorResponse(ErrorCodeServiceUnavailable, "service is not ready"))}, nil
	}
	return GetReadiness200JSONResponse{Status: Ok}, nil
}

// Only the browser route can require a fresh passkey during share creation.
type browserVerificationRequired struct{}

func (browserVerificationRequired) VisitCreateShareResponse(w http.ResponseWriter) error {
	writePublicError(w, http.StatusForbidden, "verification_required", share.ErrVerificationRequired.Error())
	return nil
}

func (h *Service) CreateShare(ctx context.Context, request CreateShareRequestObject) (CreateShareResponseObject, error) {
	principal, _ := ctx.Value(principalKey{}).(trustedPrincipal)
	if principal.accountID == uuid.Nil {
		return CreateShare401JSONResponse{UnauthorizedJSONResponse: unauthorizedResponse()}, nil
	}
	if request.Body == nil {
		return createBadRequest("request body is required"), nil
	}
	body := request.Body
	if int64(len(body.Content)) > h.maxDocumentBytes {
		return CreateShare413JSONResponse{ContentTooLargeJSONResponse: ContentTooLargeJSONResponse(errorResponse(ErrorCodeContentTooLarge, "document content is too large"))}, nil
	}
	format := share.FormatMarkdown
	if body.Format != nil {
		if !body.Format.Valid() {
			return createBadRequest("format must be markdown or html"), nil
		}
		format = string(*body.Format)
	}
	if format == share.FormatHTML && strings.TrimSpace(body.Content) == "" {
		return createBadRequest("HTML content must not be empty"), nil
	}
	if strings.ContainsRune(body.Content, '\x00') {
		return createBadRequest("content must not contain NUL characters"), nil
	}
	if body.ExpiresIn != nil && (*body.ExpiresIn <= 0 || *body.ExpiresIn > 315360000) {
		return createBadRequest("expires_in must be between 1 and 315360000"), nil
	}
	if body.MaxViews != nil && *body.MaxViews <= 0 {
		return createBadRequest("max_views must be positive"), nil
	}
	preview, validationError := normalizePreview(body.Preview)
	if validationError != "" {
		return createBadRequest(validationError), nil
	}
	telegramInstantView := body.TelegramInstantView != nil && *body.TelegramInstantView
	if telegramInstantView {
		if format == share.FormatHTML {
			return createBadRequest("telegram_instant_view requires Markdown"), nil
		}
		if preview == nil {
			return createBadRequest("telegram_instant_view requires preview"), nil
		}
		if body.ExpiresIn != nil {
			return createBadRequest("telegram_instant_view cannot be combined with expires_in"), nil
		}
		if body.MaxViews != nil {
			return createBadRequest("telegram_instant_view cannot be combined with max_views"), nil
		}
	}

	id := uuid.New()
	for range maxTokenAttempts {
		token, tokenHash, err := h.tokens.Generate()
		if err != nil {
			h.logError(ctx, "generate capability token", err)
			return createInternalError(), nil
		}
		created, err := h.repository.Create(ctx, share.CreateParams{
			AccountID: principal.accountID, ConfirmSession: principal.confirmSession,
			ID: id, TokenHash: tokenHash, LinkToken: token, Content: body.Content, Format: format,
			ExpiresIn: body.ExpiresIn, MaxViews: body.MaxViews, Preview: preview,
			TelegramInstantView: telegramInstantView,
		})
		if errors.Is(err, share.ErrVerificationRequired) {
			return browserVerificationRequired{}, nil
		}
		if errors.Is(err, share.ErrSessionChanged) {
			return CreateShare401JSONResponse{UnauthorizedJSONResponse: UnauthorizedJSONResponse{
				Body: errorResponse(ErrorCodeUnauthorized, "browser authorization changed"),
			}}, nil
		}
		if errors.Is(err, share.ErrTokenCollision) {
			continue
		}
		if err != nil {
			h.logError(ctx, "create share", err)
			return createInternalError(), nil
		}
		telemetry.SetShareID(ctx, created.ID.String())
		return CreateShare201JSONResponse{
			Format: body.Format, Id: created.ID, ShareUrl: share.PublicURL(h.publicViewerURL, token, created.Preview != nil), CreatedAt: created.CreatedAt,
			ExpiresAt: created.ExpiresAt, MaxViews: created.MaxViews, Preview: responsePreview(created.Preview),
			TelegramInstantView: created.TelegramInstantView,
		}, nil
	}
	h.logError(ctx, "create share", errors.New("token collision retry limit reached"))
	return createInternalError(), nil
}

func normalizePreview(preview *PreviewMetadata) (*share.PreviewMetadata, string) {
	if preview == nil {
		return nil, ""
	}
	title := strings.TrimSpace(preview.Title)
	description := strings.TrimSpace(preview.Description)
	for _, field := range []struct {
		name  string
		value string
		limit int
	}{
		{name: "preview.title", value: title, limit: maxPreviewTitleRunes},
		{name: "preview.description", value: description, limit: maxPreviewDescriptionRunes},
	} {
		if field.value == "" {
			return nil, field.name + " must not be empty"
		}
		for _, character := range field.value {
			if unicode.IsControl(character) || unicode.In(character, unicode.Zl, unicode.Zp) {
				return nil, field.name + " must not contain control or line-separator characters"
			}
		}
		if utf8.RuneCountInString(field.value) > field.limit {
			return nil, fmt.Sprintf("%s must not exceed %d characters", field.name, field.limit)
		}
	}

	result := &share.PreviewMetadata{Title: title, Description: description}
	if preview.Image != nil {
		result.Image = strings.TrimSpace(*preview.Image)
		parsed, err := url.Parse(result.Image)
		if result.Image == "" {
			return nil, "preview.image must not be empty"
		}
		if utf8.RuneCountInString(result.Image) > maxPreviewImageRunes {
			return nil, fmt.Sprintf("preview.image must not exceed %d characters", maxPreviewImageRunes)
		}
		for _, character := range result.Image {
			if unicode.IsSpace(character) || unicode.IsControl(character) || unicode.In(character, unicode.Zl, unicode.Zp) {
				return nil, "preview.image must not contain whitespace or control characters"
			}
		}
		if err != nil || parsed.Hostname() == "" || (parsed.Scheme != "https" && parsed.Scheme != "http") || parsed.User != nil {
			return nil, "preview.image must be an absolute HTTP(S) URL without credentials"
		}
		if port := parsed.Port(); port != "" {
			portNumber, err := strconv.ParseUint(port, 10, 16)
			if err != nil || portNumber == 0 {
				return nil, "preview.image must use a valid TCP port"
			}
		}
	}
	if preview.Locale != nil {
		result.Locale = strings.TrimSpace(*preview.Locale)
		if !previewLocalePattern.MatchString(result.Locale) {
			return nil, "preview.locale must use language_TERRITORY format"
		}
	}
	return result, ""
}

func responsePreview(preview *share.PreviewMetadata) *PreviewMetadata {
	if preview == nil {
		return nil
	}
	result := &PreviewMetadata{Title: preview.Title, Description: preview.Description}
	if preview.Image != "" {
		result.Image = &preview.Image
	}
	if preview.Locale != "" {
		result.Locale = &preview.Locale
	}
	return result
}

func (h *Service) ConsumeShare(ctx context.Context, request ConsumeShareRequestObject) (ConsumeShareResponseObject, error) {
	tokenHash, err := share.HashToken(request.Share)
	if err != nil {
		return ConsumeShare400JSONResponse{BadRequestJSONResponse: BadRequestJSONResponse(errorResponse(ErrorCodeInvalidRequest, "invalid share token"))}, nil
	}
	consumed, err := h.repository.Consume(ctx, tokenHash)
	if err != nil {
		switch {
		case errors.Is(err, share.ErrNotFound):
			return ConsumeShare404JSONResponse{NotFoundJSONResponse: NotFoundJSONResponse(errorResponse(ErrorCodeNotFound, "share not found"))}, nil
		case errors.Is(err, share.ErrExpired):
			return consumeGone(ErrorCodeExpired, "share has expired"), nil
		case errors.Is(err, share.ErrRevoked):
			return consumeGone(ErrorCodeRevoked, "share has been revoked"), nil
		case errors.Is(err, share.ErrViewLimitExhausted):
			return consumeGone(ErrorCodeViewLimitExhausted, "share view limit is exhausted"), nil
		default:
			h.logError(ctx, "consume share", err)
			return ConsumeShare500JSONResponse{InternalErrorJSONResponse: InternalErrorJSONResponse(errorResponse(ErrorCodeInternalError, "internal server error"))}, nil
		}
	}
	telemetry.SetShareID(ctx, consumed.ID.String())
	cacheControl := "no-store"
	var format *ShareFormat
	if consumed.Format == share.FormatHTML {
		format = new(Html)
	}
	return ConsumeShare200JSONResponse{
		Body: Share{
			Format: format, Content: consumed.Content, CreatedAt: consumed.CreatedAt, ExpiresAt: consumed.ExpiresAt,
			MaxViews: consumed.MaxViews, ViewCount: consumed.ViewCount, ViewsRemaining: consumed.ViewsRemaining,
		},
		Headers: ConsumeShare200ResponseHeaders{CacheControl: &cacheControl},
	}, nil
}

func (h *Service) RevokeShare(ctx context.Context, request RevokeShareRequestObject) (RevokeShareResponseObject, error) {
	accountID := authorizedAccount(ctx)
	if accountID == uuid.Nil {
		return RevokeShare401JSONResponse{UnauthorizedJSONResponse: unauthorizedResponse()}, nil
	}
	telemetry.SetShareID(ctx, request.Share.String())
	found, err := h.repository.Revoke(ctx, accountID, request.Share)
	if err != nil {
		h.logError(ctx, "revoke share", err)
		return RevokeShare500JSONResponse{InternalErrorJSONResponse: InternalErrorJSONResponse(errorResponse(ErrorCodeInternalError, "internal server error"))}, nil
	}
	if !found {
		return RevokeShare404JSONResponse{NotFoundJSONResponse: NotFoundJSONResponse(errorResponse(ErrorCodeNotFound, "share not found"))}, nil
	}
	return RevokeShare204Response{}, nil
}

func (h *Service) logError(ctx context.Context, message string, err error) {
	requestID := ""
	if info := telemetry.Info(ctx); info != nil {
		requestID = info.RequestID
	}
	h.logger.Error(message, "request_id", requestID, "error", err)
}

func errorResponse(code ErrorCode, message string) Error {
	return Error{Code: code, Message: message}
}

func unauthorizedResponse() UnauthorizedJSONResponse {
	challenge := `Bearer realm="morsel"`
	return UnauthorizedJSONResponse{Body: errorResponse(ErrorCodeUnauthorized, "valid API key required"), Headers: UnauthorizedResponseHeaders{WWWAuthenticate: &challenge}}
}

func createBadRequest(message string) CreateShare400JSONResponse {
	return CreateShare400JSONResponse{BadRequestJSONResponse: BadRequestJSONResponse(errorResponse(ErrorCodeInvalidRequest, message))}
}

func createInternalError() CreateShare500JSONResponse {
	return CreateShare500JSONResponse{InternalErrorJSONResponse: InternalErrorJSONResponse(errorResponse(ErrorCodeInternalError, "internal server error"))}
}

func consumeGone(code ErrorCode, message string) ConsumeShare410JSONResponse {
	return ConsumeShare410JSONResponse{GoneJSONResponse: GoneJSONResponse(errorResponse(code, message))}
}
