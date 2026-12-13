package migrations_test

import (
	"testing"

	"github.com/google/uuid"
	"github.com/narumiruna/morsel/packages/server/internal/testdb"
	"github.com/narumiruna/morsel/packages/server/migrations"
)

func TestObjectStorageOwnershipAndDowngrade(t *testing.T) {
	pool := testdb.OpenVersion(t, 13)
	ctx := t.Context()
	owner, other, location := testdb.Account(t, pool), testdb.Account(t, pool), uuid.New()
	if _, err := pool.Exec(ctx, `INSERT INTO shares(id, account_id, token_hash, content, view_count)
		VALUES(gen_random_uuid(),$1,sha256('legacy'::bytea),'original',2)`, owner); err != nil {
		t.Fatal(err)
	}
	for _, direction := range []migrations.Direction{migrations.Up, migrations.Down, migrations.Up} {
		if err := migrations.Run(ctx, pool, direction, 1); err != nil {
			t.Fatal(err)
		}
		if testdb.Count(t, pool, `SELECT count(*) FROM shares WHERE account_id=$1 AND token_hash=sha256('legacy'::bytea) AND content='original' AND view_count=2`, owner) != 1 {
			t.Fatal("changed legacy share")
		}
	}
	if _, err := pool.Exec(ctx, `INSERT INTO storage_locations(account_id,id,provider,bucket,region,endpoint,credentials)
		VALUES($1,$2,'s3','private','us-west-1','https://s3.us-west-1.amazonaws.com',sha256('fixture'::bytea))`, owner, location); err != nil {
		t.Fatal(err)
	}
	const insert = `INSERT INTO shares(id,account_id,token_hash,content,admin_label,storage_id,object_id,object_size,object_sha256)
		VALUES(gen_random_uuid(),$1,sha256('external'::bytea),$2,'label',$3,gen_random_uuid(),1,sha256('a'::bytea))`
	if _, err := pool.Exec(ctx, insert, other, nil, location); err == nil {
		t.Fatal("foreign storage accepted")
	}
	if _, err := pool.Exec(ctx, insert, owner, "duplicate", location); err == nil {
		t.Fatal("inline and external storage accepted together")
	}
	if _, err := pool.Exec(ctx, insert, owner, nil, location); err != nil {
		t.Fatal(err)
	}
	if err := migrations.Run(ctx, pool, migrations.Down, 1); err == nil {
		t.Fatal("downgrade discarded retained location")
	}
	assertMigrationState(t, pool, 14)
	if testdb.Count(t, pool, `SELECT count(*) FROM shares WHERE storage_id=$1`, location) != 1 {
		t.Fatal("lost object reference")
	}
}
