package migrations_test

import (
	"testing"

	"github.com/narumiruna/morsel/packages/server/internal/testdb"
	"github.com/narumiruna/morsel/packages/server/migrations"
)

func TestShareFormatUpgrade(t *testing.T) {
	pool := testdb.OpenVersion(t, 14)
	ctx := t.Context()
	owner := testdb.Account(t, pool)
	if _, err := pool.Exec(ctx, `INSERT INTO shares(id,account_id,token_hash,content)
		VALUES(gen_random_uuid(),$1,sha256('legacy'::bytea),'<script>1</script>')`, owner); err != nil {
		t.Fatal(err)
	}
	if err := migrations.Run(ctx, pool, migrations.Up, 1); err != nil {
		t.Fatal(err)
	}
	if testdb.Count(t, pool, "SELECT count(*) FROM shares WHERE format='markdown' AND content='<script>1</script>'") != 1 {
		t.Fatal("upgrading must not activate old HTML")
	}
	if _, err := pool.Exec(ctx, "UPDATE shares SET format='html'"); err != nil {
		t.Fatal(err)
	}
	if err := migrations.Run(ctx, pool, migrations.Down, 1); err == nil {
		t.Fatal("downgrade discarded HTML format")
	}
	assertMigrationState(t, pool, 15)
}
