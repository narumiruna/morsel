package auth

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/narumiruna/morsel/packages/server/internal/storage"
)

// SetStorage configures object storage before the service starts serving requests.
// A nil store supports PostgreSQL storage only.
func (s *Service) SetStorage(store *storage.Store) { s.storage = store }

func storageError(err error) error {
	switch {
	case errors.Is(err, storage.ErrInvalid):
		return failure(400, "invalid_storage", "invalid storage settings")
	case errors.Is(err, storage.ErrCheck):
		return failure(400, "storage_check_failed", "storage connection check failed")
	default:
		return failure(503, "storage_unavailable", "storage unavailable")
	}
}

// Accept one flat object. The standard struct decoder also accepts duplicate
// keys, case aliases and nulls, which can hide conflicting credential fields.
func decodeStorageInput(r *http.Request) (storage.Input, error) {
	fields := make(map[string]string)
	data, err := io.ReadAll(r.Body)
	if err != nil || !utf8.Valid(data) {
		return storage.Input{}, storage.ErrInvalid
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	if tok, err := dec.Token(); err != nil || tok != json.Delim('{') {
		return storage.Input{}, storage.ErrInvalid
	}
	for dec.More() {
		key, err := dec.Token()
		name, ok := key.(string)
		if err != nil || !ok || fields[name] != "" {
			return storage.Input{}, storage.ErrInvalid
		}
		value, err := dec.Token()
		str, ok := value.(string)
		if err != nil || !ok || str == "" {
			return storage.Input{}, storage.ErrInvalid
		}
		fields[name] = str
	}
	if tok, err := dec.Token(); err != nil || tok != json.Delim('}') {
		return storage.Input{}, storage.ErrInvalid
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		return storage.Input{}, storage.ErrInvalid
	}

	// Consume only the fields for the selected form. Any leftovers are invalid,
	// including an explicit S3 endpoint or R2 region matching the default.
	take := func(name string) string {
		value := fields[name]
		delete(fields, name)
		return value
	}
	var input storage.Input
	input.Provider = take("provider")
	switch input.Provider {
	case "postgres":
	case "s3", "r2":
		if id := take("id"); id != "" {
			input.ID, err = uuid.Parse(id)
			if err != nil || len(id) != 36 || input.ID == uuid.Nil {
				return storage.Input{}, storage.ErrInvalid
			}
			break
		}
		input.Bucket = take("bucket")
		input.AccessKeyID = take("access_key_id")
		input.SecretAccessKey = take("secret_access_key")
		input.SessionToken = take("session_token")
		if input.Provider == "s3" {
			input.Region = take("region")
		} else {
			input.Endpoint = take("endpoint")
		}
		if input.Bucket == "" || input.AccessKeyID == "" || input.SecretAccessKey == "" || (input.Region == "" && input.Endpoint == "") {
			return storage.Input{}, storage.ErrInvalid
		}
	default:
		return storage.Input{}, storage.ErrInvalid
	}
	if len(fields) != 0 {
		return storage.Input{}, storage.ErrInvalid
	}
	return input, nil
}

func (s *Service) checkStorage(r *http.Request) (*session, *storage.Change, error) {
	input, err := decodeStorageInput(r)
	if err != nil {
		return nil, nil, storageError(err)
	}
	ctx := r.Context()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, nil, err
	}
	defer tx.Rollback(ctx)
	_, ss, err := s.requestAuth(r, tx, true, true)
	if err != nil {
		return nil, nil, err
	}
	// Never hold the account or session lock during provider I/O.
	if err = tx.Commit(ctx); err != nil {
		return nil, nil, err
	}
	change, err := s.storage.Check(ctx, ss.AccountID, input)
	if err != nil {
		return nil, nil, storageError(err)
	}
	return ss, change, nil
}

func (s *Service) accountStorage(w http.ResponseWriter, r *http.Request, testOnly bool) error {
	if r.URL.RawQuery != "" || r.URL.ForceQuery {
		return failure(400, "invalid_query", "query parameters are not allowed")
	}
	post := r.Method == http.MethodPost
	var checked *session
	var change *storage.Change
	var err error
	if post {
		checked, change, err = s.checkStorage(r)
		if err != nil {
			return err
		}
	}

	ctx := r.Context()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	u, ss, err := s.requestAuth(r, tx, post, post)
	if err != nil {
		return err
	}
	if post && (checked.AccountID != u.ID || checked.Generation != ss.Generation || !bytes.Equal(checked.Hash, ss.Hash)) {
		return errGeneration
	}
	var settings storage.Settings
	if !post {
		settings, err = s.storage.Settings(ctx, tx, u.ID)
	} else if !testOnly {
		settings, err = s.storage.Save(ctx, tx, u.ID, change)
	}
	if err != nil {
		return storageError(err)
	}
	if err = tx.Commit(ctx); err != nil {
		return err
	}
	w.Header().Set("X-Morsel-Account-ID", u.ID.String())
	if testOnly {
		respond(w, 204, nil)
	} else {
		respond(w, 200, settings)
	}
	return nil
}
