package share

import (
	"bytes"
	"context"
	"crypto/sha256"

	"github.com/google/uuid"
	"github.com/narumiruna/morsel/packages/server/internal/storage"
)

// A new random object ID per upload keeps retries and failed inserts from
// overwriting a committed body. Neither the object key nor the body needs a share token.
type objectRef struct {
	owner    uuid.UUID
	location *uuid.UUID
	id       *uuid.UUID
	size     *int64
	digest   []byte
}

const objectColumns = `account_id, storage_id, object_id, object_size, object_sha256`

func (o objectRef) key() string { return "morsel/" + o.id.String() + ".md" }

func (o objectRef) read(ctx context.Context, store *storage.Store) (string, error) {
	data, err := store.Read(ctx, o.owner, *o.location, o.key(), *o.size)
	if err != nil || int64(len(data)) != *o.size {
		return "", storage.ErrUnavailable
	}
	sum := sha256.Sum256(data)
	if !bytes.Equal(sum[:], o.digest) {
		return "", storage.ErrUnavailable
	}
	return string(data), nil
}

func (r *PostgresRepository) upload(ctx context.Context, p CreateParams) (objectRef, storage.Client, error) {
	loc, client, err := r.storage.Active(ctx, p.AccountID)
	if err != nil || client == nil {
		return objectRef{}, nil, err
	}
	data := []byte(p.Content)
	sum := sha256.Sum256(data)
	obj := objectRef{owner: p.AccountID, location: &loc, id: new(uuid.New()), size: new(int64(len(data))), digest: sum[:]}
	if err := client.Put(ctx, obj.key(), data); err != nil {
		return objectRef{}, nil, storage.ErrUnavailable
	}
	return obj, client, nil
}
