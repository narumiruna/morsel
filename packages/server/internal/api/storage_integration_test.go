package api

import (
	"bytes"
	"context"
	"crypto/sha256"
	"net/http"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"
	"github.com/narumiruna/morsel/packages/server/internal/storage"
	"github.com/narumiruna/morsel/packages/server/internal/testdb"
)

// Use real HTTP handlers, sessions, and PostgreSQL with only bucket I/O replaced.
type testBucket struct {
	mu         sync.Mutex
	objects    map[string][]byte
	beforeRead func()
	afterWrite func()
	failWrite  bool
}

func (b *testBucket) Put(_ context.Context, key string, data []byte) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.failWrite {
		return storage.ErrUnavailable
	}
	if b.objects == nil {
		b.objects = make(map[string][]byte)
	}
	b.objects[key] = bytes.Clone(data)
	if b.afterWrite != nil {
		b.afterWrite()
	}
	return nil
}

func (b *testBucket) Get(_ context.Context, key string, _ int64) ([]byte, error) {
	b.mu.Lock()
	hook, data := b.beforeRead, b.objects[key]
	b.mu.Unlock()
	if hook != nil {
		hook()
	}
	if data == nil {
		return nil, storage.ErrUnavailable
	}
	return bytes.Clone(data), nil
}

func (b *testBucket) Delete(_ context.Context, key string) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	delete(b.objects, key)
	return nil
}

func storageSession(t *testing.T, f *mcpDBFixture, owner uuid.UUID) http.Header {
	t.Helper()
	session := uuid.NewString()
	hash := sha256.Sum256([]byte(session))
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO auth_sessions(token_hash,account_id,generation,csrf_token,expires_at)
		VALUES($1,$2,1,'csrf',clock_timestamp()+interval '1 day')`, hash[:], owner); err != nil {
		t.Fatal(err)
	}
	return http.Header{"Cookie": {"morsel_session=" + session}, "Origin": {f.origin.String()}, "X-Csrf-Token": {"csrf"}}
}

const (
	storagePath = "/v1/account/storage"
	s3Input     = `{"provider":"s3","bucket":"private-bucket","region":"us-east-1","access_key_id":"id1","secret_access_key":"secret1"}`
	r2Input     = `{"provider":"r2","bucket":"private-bucket","endpoint":"https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com","access_key_id":"id2","secret_access_key":"secret2"}`
)

func TestStorageSwitchPreservesSharesAndOwners(t *testing.T) {
	buckets := map[string]*testBucket{"s3": {}, "r2": {}}
	f := mcpDBOpenWithStorage(t, func(l storage.Location, _ storage.Credentials) (storage.Client, error) {
		return buckets[l.Provider], nil
	})
	a, b := f.accounts[0], f.accounts[1]
	owner, other := storageSession(t, f, a.id), storageSession(t, f, b.id)
	local := f.create(t, a.keys[0], map[string]any{"content": "legacy"})
	mcpDBStatus(t, f.do(t, "", "POST", storagePath, s3Input, owner), 200)
	var s3 CreateShareResponse
	r := f.do(t, a.keys[0], "POST", "/v1/shares", `{"content":"# Cloud title\nprivate body","preview":{"title":"Cloud title","description":"Test"},"telegram_instant_view":true}`, nil)
	mcpDBStatus(t, r, 201)
	mcpDBUnmarshal(t, r.body, &s3)
	mcpDBStatus(t, f.do(t, "", "POST", storagePath, r2Input, owner), 200)
	r2 := f.create(t, a.keys[1], map[string]any{"format": "html", "content": "<title>Second bucket</title>", "max_views": 1})
	foreign := f.create(t, b.keys[0], map[string]any{"content": "other account"})
	mcpDBStatus(t, f.do(t, "", "POST", storagePath, `{"provider":"postgres"}`, owner), 200)
	after := f.create(t, a.keys[0], map[string]any{"content": "back to local"})
	for _, id := range []uuid.UUID{local.Id, foreign.Id, after.Id} {
		if testdb.Count(t, f.pool, `SELECT count(*) FROM shares WHERE id=$1 AND storage_id IS NULL AND content IS NOT NULL`, id) != 1 {
			t.Fatal("local content moved")
		}
	}
	for provider, created := range map[string]CreateShareResponse{"s3": s3, "r2": r2} {
		var object uuid.UUID
		if err := f.pool.QueryRow(t.Context(), `SELECT s.object_id FROM shares s JOIN storage_locations l
			ON s.storage_id=l.id AND s.account_id=l.account_id WHERE s.id=$1 AND l.provider=$2 AND s.content IS NULL`, created.Id, provider).Scan(&object); err != nil {
			t.Fatal(err)
		}
		if _, err := buckets[provider].Get(t.Context(), "morsel/"+object.String()+".md", 0); err != nil {
			t.Fatal("wrong bucket or missing upload")
		}
		if strings.Contains(created.ShareUrl, "private-bucket") || strings.Contains(created.ShareUrl, "secret") {
			t.Fatal("private metadata in link")
		}
	}
	token := mcpDBToken(t, s3)
	preview := f.do(t, "", "GET", "/s/"+token, "", nil)
	if !bytes.Contains(preview.body, []byte("private body")) {
		t.Fatal("missing Instant View article")
	}
	list := f.do(t, "", "GET", "/v1/account/shares?q=Cloud", "", owner)
	mcpDBStatus(t, list, 200)
	if !bytes.Contains(list.body, []byte(s3.Id.String())) || bytes.Contains(list.body, []byte("private body")) {
		t.Fatal("incorrect metadata search")
	}
	mcpDBViews(t, f, s3.Id, 0)
	var read Share
	mcpDBSuccess(t, f.call(t, b.keys[0], "get_share", map[string]any{"token": token}, nil), &read)
	if read.Content != "# Cloud title\nprivate body" {
		t.Fatal("MCP read incorrect")
	}
	mcpDBStatus(t, f.do(t, a.keys[0], "DELETE", "/v1/shares/"+s3.Id.String(), "", nil), 204)
	mcpDBStatus(t, f.do(t, "", "GET", "/v1/shares/"+token, "", nil), 410)
	detailPath := "/v1/account/shares/" + s3.Id.String()
	mcpDBStatus(t, f.do(t, "", "GET", detailPath, "", other), 404)
	detail := f.do(t, "", "GET", detailPath, "", owner)
	mcpDBStatus(t, detail, 200)
	if !bytes.Contains(detail.body, []byte("private body")) || bytes.Contains(detail.body, []byte("private-bucket")) {
		t.Fatal("incorrect owner detail")
	}
	mcpDBViews(t, f, s3.Id, 1)
	var html Share
	htmlRead := f.do(t, "", "GET", "/v1/shares/"+mcpDBToken(t, r2), "", nil)
	mcpDBStatus(t, htmlRead, 200)
	mcpDBUnmarshal(t, htmlRead.body, &html)
	if html.Format == nil || *html.Format != Html || html.Content != "<title>Second bucket</title>" {
		t.Fatal("external HTML did not round-trip")
	}
	for _, item := range []CreateShareResponse{local, foreign, after} {
		mcpDBStatus(t, f.do(t, "", "GET", "/v1/shares/"+mcpDBToken(t, item), "", nil), 200)
	}
	mcpDBStatus(t, f.do(t, "", "GET", "/v1/shares/"+mcpDBToken(t, r2), "", nil), 410)
}

func TestBrowserUploadRechecksSessionAfterCloudWrite(t *testing.T) {
	for _, tc := range []struct {
		name, change, code string
		status             int
	}{
		{"logout", "DELETE FROM auth_sessions", "unauthorized", 401},
		{"verification expired", "UPDATE auth_sessions SET verified_at=clock_timestamp()-interval '13 hours'", "verification_required", 403},
	} {
		t.Run(tc.name, func(t *testing.T) {
			bucket := &testBucket{}
			f := mcpDBOpenWithStorage(t, func(storage.Location, storage.Credentials) (storage.Client, error) {
				return bucket, nil
			})
			owner := storageSession(t, f, f.accounts[0].id)
			mcpDBStatus(t, f.do(t, "", "POST", storagePath, s3Input, owner), 200)
			bucket.afterWrite = func() {
				if _, err := f.pool.Exec(t.Context(), tc.change); err != nil {
					t.Error(err)
				}
			}
			response := f.do(t, "", "POST", "/v1/account/shares", `{"format":"html","content":"<h1>Report</h1>"}`, owner)
			mcpDBStatus(t, response, tc.status)
			var failure struct{ Code string }
			mcpDBUnmarshal(t, response.body, &failure)
			if failure.Code != tc.code {
				t.Fatalf("got %s, want %s", failure.Code, tc.code)
			}
			bucket.mu.Lock()
			defer bucket.mu.Unlock()
			if len(bucket.objects) != 0 || testdb.Count(t, f.pool, "SELECT count(*) FROM shares") != 0 {
				t.Fatal("expired session retained a share or object")
			}
		})
	}
}

func TestObjectStorageConcurrentFinalViewRESTAndMCP(t *testing.T) {
	for _, input := range []string{s3Input, r2Input} {
		bucket := &testBucket{}
		f := mcpDBOpenWithStorage(t, func(storage.Location, storage.Credentials) (storage.Client, error) { return bucket, nil })
		mcpDBStatus(t, f.do(t, "", "POST", storagePath, input, storageSession(t, f, f.accounts[0].id)), 200)
		raceFinalView(t, f)
	}
}

func TestStorageFailureAndConcurrentAvailability(t *testing.T) {
	bucket := &testBucket{}
	f := mcpDBOpenWithStorage(t, func(storage.Location, storage.Credentials) (storage.Client, error) { return bucket, nil })
	a := f.accounts[0]
	owner := storageSession(t, f, a.id)
	mcpDBStatus(t, f.do(t, "", "POST", storagePath, r2Input, owner), 200)
	bucket.mu.Lock()
	bucket.failWrite = true
	bucket.mu.Unlock()
	mcpDBStatus(t, f.do(t, a.keys[0], "POST", "/v1/shares", `{"content":"not stored"}`, nil), 500)
	if testdb.Count(t, f.pool, "SELECT count(*) FROM shares") != 0 {
		t.Fatal("failed write persisted a share")
	}
	bucket.mu.Lock()
	bucket.failWrite = false
	bucket.mu.Unlock()
	// A definite database rejection must clean up the just-uploaded object.
	if _, err := f.pool.Exec(t.Context(), `ALTER TABLE shares ADD CONSTRAINT reject_fixture CHECK (admin_label <> 'reject')`); err != nil {
		t.Fatal(err)
	}
	mcpDBStatus(t, f.do(t, a.keys[0], "POST", "/v1/shares", `{"content":"reject"}`, nil), 500)
	bucket.mu.Lock()
	remaining := len(bucket.objects)
	bucket.mu.Unlock()
	if remaining != 0 {
		t.Fatal("failed insert left an object")
	}
	item := f.create(t, a.keys[0], map[string]any{"content": "body", "max_views": 1})
	path := "/v1/shares/" + mcpDBToken(t, item)
	var id uuid.UUID
	if err := f.pool.QueryRow(t.Context(), `SELECT object_id FROM shares WHERE id=$1`, item.Id).Scan(&id); err != nil {
		t.Fatal(err)
	}
	key := "morsel/" + id.String() + ".md"
	for _, data := range [][]byte{nil, []byte("edit")} {
		_ = bucket.Put(t.Context(), key, data)
		mcpDBStatus(t, f.do(t, "", "GET", path, "", nil), 500)
		mcpDBViews(t, f, item.Id, 0)
	}
	_ = bucket.Put(t.Context(), key, []byte("body"))
	mcpDBStatus(t, f.do(t, "", "GET", path, "", nil), 200)
	mcpDBViews(t, f, item.Id, 1)
	for _, state := range []string{"revoked_at", "expires_at"} {
		item := f.create(t, a.keys[0], map[string]any{"content": "pending"})
		bucket.mu.Lock()
		bucket.beforeRead = func() {
			if _, err := f.pool.Exec(t.Context(), `UPDATE shares SET `+state+`=clock_timestamp()-interval '1 second' WHERE id=$1`, item.Id); err != nil {
				t.Error(err)
			}
		}
		bucket.mu.Unlock()
		mcpDBStatus(t, f.do(t, "", "GET", "/v1/shares/"+mcpDBToken(t, item), "", nil), 410)
		mcpDBViews(t, f, item.Id, 0)
	}
	bucket.mu.Lock()
	bucket.beforeRead = func() {
		if _, err := f.pool.Exec(t.Context(), "DELETE FROM auth_sessions WHERE account_id=$1", a.id); err != nil {
			t.Error(err)
		}
	}
	bucket.mu.Unlock()
	mcpDBStatus(t, f.do(t, "", "GET", "/v1/account/shares/"+item.Id.String(), "", owner), 401)
}
