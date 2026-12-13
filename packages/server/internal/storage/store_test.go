package storage

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"encoding/hex"
	"encoding/json"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/narumiruna/morsel/packages/server/internal/config"
	"github.com/narumiruna/morsel/packages/server/internal/testdb"
)

func TestStorageKeyRestartAndLoss(t *testing.T) {
	ctx := t.Context()
	pool := testdb.Open(t)
	owner, other := testdb.Account(t, pool), testdb.Account(t, pool)
	raw := [32]byte{0, 1, 2, 3, 0xff, 0x80}
	t.Setenv("MORSEL_DATABASE_URL", "postgres://localhost/morsel_test")
	t.Setenv("MORSEL_URL", "https://morsel.example")
	t.Setenv("ENCRYPTION_KEY", hex.EncodeToString(raw[:]))
	load := func() *[32]byte {
		t.Helper()
		cfg, err := config.Load()
		if err != nil {
			t.Fatal(err)
		}
		return cfg.EncryptionKey
	}
	loc := Location{Provider: "s3", Bucket: "private", Region: "us-east-1", Endpoint: "https://s3.us-east-1.amazonaws.com"}
	credentials := Credentials{AccessKeyID: "example-id", SecretAccessKey: "never-in-db", SessionToken: "session-value"}
	save := func(s *Store, id uuid.UUID) (Settings, error) {
		t.Helper()
		tx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback(ctx)
		settings, err := s.Save(ctx, tx, id, &Change{owner: id, location: loc, credentials: credentials})
		if err != nil {
			return Settings{}, err
		}
		return settings, tx.Commit(ctx)
	}
	first, err := save(New(pool, load(), NewClient), owner)
	if err != nil || first.ActiveID == nil {
		t.Fatalf("first save: %v", err)
	}
	var sealed []byte
	if err := pool.QueryRow(ctx, `SELECT credentials FROM storage_locations WHERE account_id=$1`, owner).Scan(&sealed); err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{credentials.AccessKeyID, credentials.SecretAccessKey, credentials.SessionToken} {
		if bytes.Contains(sealed, []byte(field)) {
			t.Fatal("plaintext credential in storage")
		}
	}
	// The old file-backed format used the 32 raw bytes and this exact AAD.
	// Check independently of Store's key decoding, cipher and binding helpers.
	block, err := aes.NewCipher(raw[:])
	if err != nil {
		t.Fatal(err)
	}
	box, err := cipher.NewGCMWithRandomNonce(block)
	if err != nil {
		t.Fatal(err)
	}
	aad, _ := json.Marshal([]string{owner.String(), loc.Provider, loc.Bucket, loc.Region, loc.Endpoint})
	plaintext, err := box.Open(nil, nil, sealed, aad)
	var decoded Credentials
	if err != nil || json.Unmarshal(plaintext, &decoded) != nil || decoded != credentials {
		t.Fatal("incompatible with raw-key credential format")
	}
	for _, env := range []string{"", hex.EncodeToString(make([]byte, 32))} {
		t.Setenv("ENCRYPTION_KEY", env)
		unavailable := New(pool, load(), func(Location, Credentials) (Client, error) {
			t.Fatal("missing or wrong key reached the provider")
			return nil, ErrUnavailable
		})
		if _, _, err := unavailable.Active(ctx, owner); !errors.Is(err, ErrUnavailable) {
			t.Fatal("missing or wrong key fell back to local")
		}
		if _, err := unavailable.Read(ctx, owner, *first.ActiveID, "object", 1); !errors.Is(err, ErrUnavailable) {
			t.Fatal("read with missing or wrong key")
		}
		if _, err := save(unavailable, owner); !errors.Is(err, ErrUnavailable) {
			t.Fatal("overwrote credentials with missing or wrong key")
		}
		if id, client, err := unavailable.Active(ctx, other); err != nil || client != nil || id != uuid.Nil {
			t.Fatal("PostgreSQL account requires a key")
		}
	}
	t.Setenv("ENCRYPTION_KEY", hex.EncodeToString(raw[:]))
	restarted := New(pool, load(), func(l Location, c Credentials) (Client, error) {
		if l.ID != *first.ActiveID || c != credentials {
			t.Fatal("credentials did not survive restart or crossed owners")
		}
		return NewClient(l, c)
	})
	if id, client, err := restarted.Active(ctx, owner); err != nil || client == nil || id != *first.ActiveID {
		t.Fatalf("restart: %v", err)
	}
	if _, err := save(restarted, other); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE storage_locations SET credentials=$1 WHERE account_id=$2`, sealed, other); err != nil {
		t.Fatal(err)
	}
	if _, _, err := restarted.Active(ctx, other); !errors.Is(err, ErrUnavailable) {
		t.Fatal("copied credentials usable across accounts")
	}
	if _, err := pool.Exec(ctx, `UPDATE storage_locations SET bucket='different' WHERE account_id=$1`, owner); err != nil {
		t.Fatal(err)
	}
	if _, _, err := restarted.Active(ctx, owner); !errors.Is(err, ErrUnavailable) {
		t.Fatal("credentials usable for altered destination")
	}
	if testdb.Count(t, pool, `SELECT count(*) FROM storage_locations WHERE active`) != 2 {
		t.Fatal("failed save changed selection")
	}
}
