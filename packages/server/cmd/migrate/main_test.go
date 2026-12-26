package main

import (
	"context"
	"testing"

	"github.com/narumiruna/morsel/packages/server/internal/testdb"
	"github.com/narumiruna/morsel/packages/server/migrations"
)

func TestMigrateRunsResumableLabelsOnlyForApplicableSchema(t *testing.T) {
	pool := testdb.OpenVersion(t, 7)
	testdb.Account(t, pool)
	ctx := t.Context()
	if _, err := pool.Exec(ctx, `INSERT INTO shares(id,token_hash,content)
  SELECT md5(n::text)::uuid,sha256(convert_to(n::text,'UTF8')),'# **Legacy** '||n FROM generate_series(1,35) n`); err != nil {
		t.Fatal(err)
	}
	// Normal up applies the label schema and finishes all pending batches.
	if err := migrate(ctx, pool, migrations.Up, 0); err != nil {
		t.Fatal(err)
	}
	if n := testdb.Count(t, pool, `SELECT count(*) FROM shares WHERE admin_label IS NOT NULL`); n != 35 {
		t.Fatalf("normal up did not finish all batches: %d", n)
	}
	if err := migrate(ctx, pool, migrations.Up, 0); err != nil {
		t.Fatal(err)
	}
	// Roll back past the label migration even when new migrations are added.
	steps := testdb.Count(t, pool, "SELECT count(*) FROM schema_migrations WHERE version > 7")
	if err := migrate(ctx, pool, migrations.Down, int(steps)); err != nil {
		t.Fatal(err)
	}
	if version := testdb.Count(t, pool, "SELECT max(version) FROM schema_migrations"); version != 7 {
		t.Fatalf("rolled back to schema %d, want 7 before restoring labels", version)
	}
	if err := migrate(ctx, pool, migrations.Up, 1); err != nil {
		t.Fatal(err)
	}
	if err := migrate(ctx, pool, migrations.Up, 1); err != nil {
		t.Fatal(err)
	}
	if n := testdb.Count(t, pool, `SELECT count(*) FROM shares WHERE admin_label LIKE 'Legacy %'`); n != 35 {
		t.Fatalf("recovery labels=%d", n)
	}
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if err := migrate(cancelled, pool, migrations.Up, 0); err == nil {
		t.Fatal("cancelled migration succeeded")
	}
}
