package storage

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Store struct {
	pool   *pgxpool.Pool
	key    *[32]byte
	client func(Location, Credentials) (Client, error)
}

func New(pool *pgxpool.Pool, key *[32]byte, factory func(Location, Credentials) (Client, error)) *Store {
	return &Store{pool: pool, key: key, client: factory}
}

func (s *Store) Settings(ctx context.Context, tx pgx.Tx, owner uuid.UUID) (Settings, error) {
	result := Settings{CloudEnabled: s.cloudEnabled(), Locations: []Location{}}
	rows, err := tx.Query(ctx, `SELECT id,provider,bucket,region,endpoint,active FROM storage_locations
		WHERE account_id=$1 ORDER BY provider,bucket,region,endpoint`, owner)
	if err != nil {
		return Settings{}, ErrUnavailable
	}
	defer rows.Close()
	for rows.Next() {
		var loc Location
		var active bool
		if err := rows.Scan(&loc.ID, &loc.Provider, &loc.Bucket, &loc.Region, &loc.Endpoint, &active); err != nil {
			return Settings{}, ErrUnavailable
		}
		if active {
			result.ActiveID = &loc.ID
		}
		result.Locations = append(result.Locations, loc)
	}
	if rows.Err() != nil {
		return Settings{}, ErrUnavailable
	}
	return result, nil
}

// Change is a checked selection, not a browser-supplied authorization.
type Change struct {
	owner       uuid.UUID
	location    Location
	credentials Credentials
	previous    []byte
}

// Check does not hold the account/session locks while waiting for the provider.
func (s *Store) Check(ctx context.Context, owner uuid.UUID, input Input) (*Change, error) {
	if owner == uuid.Nil {
		return nil, ErrInvalid
	}
	change := &Change{owner: owner, location: input.Location}
	if input.Provider == "postgres" {
		if input != (Input{Location: Location{Provider: "postgres"}}) {
			return nil, ErrInvalid
		}
		return change, nil
	}
	if input.Provider != "s3" && input.Provider != "r2" {
		return nil, ErrInvalid
	}
	if !s.cloudEnabled() {
		return nil, ErrUnavailable
	}
	var client Client
	var err error
	if input.ID != uuid.Nil {
		if input != (Input{Location: Location{Provider: input.Provider, ID: input.ID}}) {
			return nil, ErrInvalid
		}
		var loc Location
		loc, client, change.previous, err = s.lookup(ctx, owner, &input.ID)
		if errors.Is(err, pgx.ErrNoRows) || (err == nil && loc.Provider != input.Provider) {
			return nil, ErrInvalid
		}
	} else {
		if input.AccessKeyID == "" || input.SecretAccessKey == "" {
			return nil, ErrInvalid
		}
		change.location, err = Normalize(input.Location)
		if err != nil {
			return nil, ErrInvalid
		}
		change.credentials = input.Credentials
		client, err = s.client(change.location, input.Credentials)
	}
	if err != nil {
		return nil, err
	}
	key := "morsel/check-" + uuid.NewString()
	data := make([]byte, 32)
	rand.Read(data)
	if client.Put(ctx, key, data) != nil {
		return nil, ErrCheck
	}
	got, err := client.Get(ctx, key, int64(len(data)))
	if Delete(ctx, client, key) != nil || err != nil || !bytes.Equal(got, data) {
		return nil, ErrCheck
	}
	return change, nil
}

// Delete bounds cleanup even if the request has already been cancelled.
func Delete(ctx context.Context, client Client, key string) error {
	cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()
	return client.Delete(cleanup, key)
}

// Save runs under the caller's freshly reauthorized account lock. The target
// tuple never changes, so rotating a key also repairs existing shares.
func (s *Store) Save(ctx context.Context, tx pgx.Tx, owner uuid.UUID, change *Change) (Settings, error) {
	if change == nil || owner != change.owner || owner == uuid.Nil {
		return Settings{}, ErrInvalid
	}
	loc := change.location
	if loc.Provider != "postgres" && !s.cloudEnabled() {
		return Settings{}, ErrUnavailable
	}
	if _, err := tx.Exec(ctx, `UPDATE storage_locations SET active=false WHERE account_id=$1 AND active`, owner); err != nil {
		return Settings{}, ErrUnavailable
	}
	switch {
	case loc.Provider == "postgres":
	case loc.ID != uuid.Nil:
		tag, err := tx.Exec(ctx, `UPDATE storage_locations SET active=true
			WHERE account_id=$1 AND id=$2 AND credentials=$3`, owner, loc.ID, change.previous)
		if err != nil || tag.RowsAffected() != 1 {
			return Settings{}, ErrUnavailable
		}
	default:
		box, err := s.cipher()
		if err != nil {
			return Settings{}, ErrUnavailable
		}
		// A valid-looking but different server key must not overwrite this
		// account's saved credentials or mix keys across its locations.
		var existing Location
		var encrypted []byte
		err = tx.QueryRow(ctx, `SELECT provider,bucket,region,endpoint,credentials
			FROM storage_locations WHERE account_id=$1 LIMIT 1`, owner).
			Scan(&existing.Provider, &existing.Bucket, &existing.Region, &existing.Endpoint, &encrypted)
		if err == nil {
			_, err = box.Open(nil, nil, encrypted, binding(owner, existing))
		}
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return Settings{}, ErrUnavailable
		}
		plaintext, _ := json.Marshal(change.credentials)
		sealed := box.Seal(nil, nil, plaintext, binding(owner, loc))
		_, err = tx.Exec(ctx, `INSERT INTO storage_locations(account_id,id,provider,bucket,region,endpoint,credentials,active)
			VALUES ($1,$2,$3,$4,$5,$6,$7,true)
			ON CONFLICT (account_id,provider,bucket,region,endpoint) DO UPDATE
			SET credentials=excluded.credentials, active=true`, owner, uuid.New(), loc.Provider, loc.Bucket, loc.Region, loc.Endpoint, sealed)
		if err != nil {
			return Settings{}, ErrUnavailable
		}
	}
	return s.Settings(ctx, tx, owner)
}

func (s *Store) lookup(ctx context.Context, owner uuid.UUID, id *uuid.UUID) (Location, Client, []byte, error) {
	var loc Location
	var sealed []byte
	err := s.pool.QueryRow(ctx, `SELECT id,provider,bucket,region,endpoint,credentials FROM storage_locations
		WHERE account_id=$1 AND (($2::uuid IS NULL AND active) OR id=$2)`, owner, id).
		Scan(&loc.ID, &loc.Provider, &loc.Bucket, &loc.Region, &loc.Endpoint, &sealed)
	if errors.Is(err, pgx.ErrNoRows) {
		return Location{}, nil, nil, pgx.ErrNoRows
	}
	if err != nil {
		return Location{}, nil, nil, ErrUnavailable
	}
	box, err := s.cipher()
	if err != nil {
		return Location{}, nil, nil, ErrUnavailable
	}
	data, err := box.Open(nil, nil, sealed, binding(owner, loc))
	var creds Credentials
	if err != nil || json.Unmarshal(data, &creds) != nil {
		return Location{}, nil, nil, ErrUnavailable
	}
	client, err := s.client(loc, creds)
	if err != nil {
		return Location{}, nil, nil, ErrUnavailable
	}
	return loc, client, sealed, nil
}

// Active selects the destination once for a new share. A configured but
// inaccessible location must not silently fall back to PostgreSQL.
func (s *Store) Active(ctx context.Context, owner uuid.UUID) (uuid.UUID, Client, error) {
	if s == nil {
		return uuid.Nil, nil, nil
	}
	loc, client, _, err := s.lookup(ctx, owner, nil)
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, nil, nil
	}
	return loc.ID, client, err
}

func (s *Store) Read(ctx context.Context, owner, id uuid.UUID, key string, size int64) ([]byte, error) {
	if s == nil || id == uuid.Nil {
		return nil, ErrUnavailable
	}
	_, client, _, err := s.lookup(ctx, owner, &id)
	if err != nil {
		return nil, ErrUnavailable
	}
	return client.Get(ctx, key, size)
}
