package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/narumiruna/morsel/packages/server/internal/storage"
)

const (
	storagePath     = "/v1/account/storage"
	storageTestPath = storagePath + "/test"
	postgresBody    = `{"provider":"postgres"}`
	s3Body          = `{"provider":"s3","bucket":"private-test","region":"us-east-1","access_key_id":"test-access","secret_access_key":"test-secret","session_token":"test-token"}`
	r2Body          = `{"provider":"r2","bucket":"private-test","endpoint":"https://0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com","access_key_id":"test-access","secret_access_key":"test-secret"}`
)

type storageProbe struct {
	credentials storage.Credentials
	key         string
	data        []byte
	checks      int
	putErr      error
	onDelete    func()
}

func (p *storageProbe) client(_ storage.Location, creds storage.Credentials) (storage.Client, error) {
	p.credentials = creds
	return p, nil
}

func (p *storageProbe) Put(_ context.Context, key string, data []byte) error {
	p.checks++
	if p.putErr != nil {
		return p.putErr
	}
	p.key, p.data = key, bytes.Clone(data)
	return nil
}

func (p *storageProbe) Get(_ context.Context, key string, size int64) ([]byte, error) {
	if key != p.key || size != int64(len(p.data)) || size == 0 {
		return nil, errors.New("unexpected read")
	}
	return bytes.Clone(p.data), nil
}

func (p *storageProbe) Delete(_ context.Context, key string) error {
	if key != p.key {
		return errors.New("unexpected delete")
	}
	p.key, p.data = "", nil
	if p.onDelete != nil {
		p.onDelete()
	}
	return nil
}

func storageResponse(t *testing.T, w *httptest.ResponseRecorder, status int, owner, code string) storage.Settings {
	t.Helper()
	requireStatus(t, w, status)
	if w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("X-Morsel-Account-ID") != owner {
		t.Fatalf("unexpected storage response headers: %v", w.Header())
	}
	for _, secret := range []string{"access_key_id", "secret_access_key", "session_token", "test-access", "test-secret", "test-token", "provider detail"} {
		if strings.Contains(w.Body.String(), secret) {
			t.Fatal("storage response exposed credentials or provider details")
		}
	}
	var settings storage.Settings
	switch status {
	case 200:
		dec := json.NewDecoder(w.Body)
		dec.DisallowUnknownFields()
		if !strings.Contains(w.Body.String(), `"active_id"`) || !strings.Contains(w.Body.String(), `"cloud_enabled"`) || dec.Decode(&settings) != nil || settings.Locations == nil {
			t.Fatal("invalid storage settings response")
		}
	case 204:
		if w.Body.Len() != 0 {
			t.Fatal("test response has a body")
		}
	default:
		var result struct{ Code string }
		if json.Unmarshal(w.Body.Bytes(), &result) != nil || result.Code != code {
			t.Fatalf("expected %q, got %s", code, w.Body.String())
		}
	}
	return settings
}

func TestAccountStorageLifecycleAndIsolation(t *testing.T) {
	s, pool := testService(t)
	admin := enroll(t, s, pool)
	user, _ := inviteAuthenticator(t, s, pool, "User")
	owner := user.state(t)["account_id"].(string)
	adminID := admin.state(t)["account_id"].(string)
	assertLocal := func(b *browser, id string) {
		t.Helper()
		got := storageResponse(t, b.request("GET", storagePath, nil), 200, id, "")
		if got.ActiveID != nil || len(got.Locations) != 0 {
			t.Fatal("expected PostgreSQL and no saved locations")
		}
	}
	probe := &storageProbe{}
	s.SetStorage(storage.New(pool, nil, probe.client))
	assertLocal(user, owner)
	if got := storageResponse(t, user.request("POST", storagePath, []byte(postgresBody)), 200, owner, ""); got.CloudEnabled {
		t.Fatal("cloud enabled without an encryption key")
	}
	storageResponse(t, user.request("POST", storageTestPath, []byte(postgresBody)), 204, owner, "")
	for _, path := range []string{storagePath, storageTestPath} {
		for _, body := range []string{s3Body, r2Body} {
			storageResponse(t, user.request("POST", path, []byte(body)), 503, "", "storage_unavailable")
		}
	}
	if probe.checks != 0 {
		t.Fatal("cloud request without an encryption key")
	}
	s.SetStorage(storage.New(pool, &[32]byte{1}, probe.client))
	storageResponse(t, user.request("POST", storageTestPath, []byte(s3Body)), 204, owner, "")
	assertLocal(user, owner)
	if probe.checks != 1 || probe.data != nil || probe.credentials != (storage.Credentials{AccessKeyID: "test-access", SecretAccessKey: "test-secret", SessionToken: "test-token"}) {
		t.Fatal("connection test did not use supplied credentials or clean up")
	}
	save := func(body string) storage.Settings {
		t.Helper()
		return storageResponse(t, user.request("POST", storagePath, []byte(body)), 200, owner, "")
	}
	first := save(s3Body)
	if !first.CloudEnabled || probe.checks != 2 || first.ActiveID == nil || *first.ActiveID == uuid.Nil || len(first.Locations) != 1 {
		t.Fatal("save did not check and activate S3")
	}
	want := storage.Location{
		ID: *first.ActiveID, Provider: "s3", Bucket: "private-test",
		Region: "us-east-1", Endpoint: "https://s3.us-east-1.amazonaws.com",
	}
	if first.Locations[0] != want {
		t.Fatal("unexpected S3 location")
	}
	reuse := `{"provider":"s3","id":"` + first.ActiveID.String() + `"}`
	assertLocal(admin, adminID)
	mixed := strings.TrimSuffix(reuse, "}") + `,"secret_access_key":"test-secret"}`
	for _, path := range []string{storagePath, storageTestPath} {
		storageResponse(t, admin.request("POST", path, []byte(reuse)), 400, "", "invalid_storage")
		storageResponse(t, user.request("POST", path, []byte(mixed)), 400, "", "invalid_storage")
	}
	if probe.checks != 2 {
		t.Fatal("foreign location reached provider")
	}
	probe.putErr = errors.New("provider detail: test-secret")
	for _, path := range []string{storagePath, storageTestPath} {
		storageResponse(t, user.request("POST", path, []byte(r2Body)), 400, "", "storage_check_failed")
	}
	current := storageResponse(t, user.request("GET", storagePath, nil), 200, owner, "")
	if current.ActiveID == nil || *current.ActiveID != *first.ActiveID || len(current.Locations) != 1 {
		t.Fatal("failed checks changed settings")
	}
	probe.putErr = nil
	r2 := save(r2Body)
	if r2.ActiveID == nil || *r2.ActiveID == *first.ActiveID || len(r2.Locations) != 2 {
		t.Fatal("R2 did not become the default alongside S3")
	}
	rotated := save(strings.Replace(s3Body, "test-secret", "test-secret-rotated", 1))
	if rotated.ActiveID == nil || *rotated.ActiveID != *first.ActiveID || len(rotated.Locations) != 2 {
		t.Fatal("rotation did not activate the existing location")
	}
	if local := save(postgresBody); local.ActiveID != nil || len(local.Locations) != 2 {
		t.Fatal("PostgreSQL selection lost saved locations")
	}
	probe.credentials = storage.Credentials{}
	if got := save(reuse); got.ActiveID == nil || *got.ActiveID != *first.ActiveID || probe.credentials.SecretAccessKey != "test-secret-rotated" {
		t.Fatal("did not reuse the rotated credentials")
	}
	assertLocal(admin, adminID)
	s.SetStorage(storage.New(pool, nil, probe.client))
	current = storageResponse(t, user.request("GET", storagePath, nil), 200, owner, "")
	if current.CloudEnabled || current.ActiveID == nil || *current.ActiveID != *first.ActiveID {
		t.Fatal("missing key concealed the active location")
	}
	storageResponse(t, user.request("POST", storagePath, []byte(reuse)), 503, "", "storage_unavailable")
	if local := save(postgresBody); local.ActiveID != nil || local.CloudEnabled || len(local.Locations) != 2 {
		t.Fatal("missing key prevented explicit switch to PostgreSQL or lost locations")
	}
}

func TestAccountStorageAuthorization(t *testing.T) {
	s, pool := testService(t)
	b, a := enrollAuthenticator(t, s, pool)
	owner := b.state(t)["account_id"].(string)
	probe := &storageProbe{}
	s.SetStorage(storage.New(pool, &[32]byte{1}, probe.client))
	storageResponse(t, newBrowser(s).request("GET", storagePath, nil), 401, "", "unauthorized")
	key := b.request("POST", "/v1/api-keys", []byte(`{"name":"storage test"}`))
	requireStatus(t, key, 201)
	var apiKey struct{ Key string }
	if err := json.Unmarshal(key.Body.Bytes(), &apiKey); err != nil || apiKey.Key == "" {
		t.Fatal("missing test API key")
	}
	for _, route := range []struct{ method, path string }{{"GET", storagePath}, {"POST", storagePath}, {"POST", storageTestPath}} {
		r := httptest.NewRequest(route.method, route.path, strings.NewReader(s3Body))
		r.Header.Set("Authorization", "Bearer "+apiKey.Key)
		r.Header.Set("Origin", s.origin)
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		storageResponse(t, w, 401, "", "unauthorized")
	}
	for _, path := range []string{storagePath, storageTestPath} {
		storageResponse(t, newBrowser(s).request("POST", path, []byte(s3Body)), 401, "", "unauthorized")
		csrf := b.csrf
		b.csrf = "wrong"
		storageResponse(t, b.request("POST", path, []byte(s3Body)), 403, "", "invalid_csrf")
		b.csrf = csrf
		r := httptest.NewRequest("POST", path, strings.NewReader(s3Body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-CSRF-Token", b.csrf)
		r.AddCookie(b.cookies[sessionCookie])
		w := httptest.NewRecorder()
		s.ServeHTTP(w, r)
		storageResponse(t, w, 403, "", "invalid_origin")
	}
	updateAuth := func(sql string) {
		t.Helper()
		ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
		defer cancel()
		if _, err := pool.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	stale := func() {
		updateAuth(`UPDATE auth_sessions SET verified_at=clock_timestamp()-interval '13 hours'`)
	}
	stale()
	storageResponse(t, b.request("GET", storagePath, nil), 200, owner, "")
	for _, path := range []string{storagePath, storageTestPath} {
		storageResponse(t, b.request("POST", path, []byte(s3Body)), 403, "", "verification_required")
	}
	if probe.checks != 0 {
		t.Fatal("unauthorized request reached provider")
	}
	verify(t, b, a)
	// Changing freshness during the round trip must neither block on an auth
	// lock nor allow the checked settings to commit after authorization lapses.
	probe.onDelete = stale
	storageResponse(t, b.request("POST", storagePath, []byte(s3Body)), 403, "", "verification_required")
	// Even if both checks independently authenticate, they must bind the same
	// generation. Both rows must be unlocked while the provider is running.
	verify(t, b, a)
	probe.onDelete = func() {
		updateAuth(`WITH changed AS (
			UPDATE accounts SET auth_generation=auth_generation+1 RETURNING id,auth_generation
		) UPDATE auth_sessions SET generation=changed.auth_generation FROM changed WHERE account_id=changed.id`)
	}
	storageResponse(t, b.request("POST", storagePath, []byte(s3Body)), 401, "", "authentication_changed")
	got := storageResponse(t, b.request("GET", storagePath, nil), 200, owner, "")
	if probe.checks != 2 || got.ActiveID != nil || len(got.Locations) != 0 {
		t.Fatal("save did not recheck authorization after provider I/O")
	}
}

func TestAccountStorageStrictInput(t *testing.T) {
	s, pool := testService(t)
	b := enroll(t, s, pool)
	probe := &storageProbe{}
	s.SetStorage(storage.New(pool, &[32]byte{1}, probe.client))
	storageResponse(t, b.request("GET", storagePath+"?account_id=other", nil), 400, "", "invalid_query")
	for _, path := range []string{storagePath, storageTestPath} {
		storageResponse(t, b.request("POST", path+"?", []byte(s3Body)), 400, "", "invalid_query")
		for _, body := range []string{
			``, `{`, `null`, `[]`, `{}`, postgresBody + `{}`, postgresBody + strings.Repeat(" ", 65536),
			`{"provider":"postgres","account_id":"other"}`, `{"provider":"postgres","bucket":""}`,
			`{"Provider":"postgres"}`, `{"provider":"s3","provider":"postgres"}`, `{"provider":null}`,
			`{"provider":"postgres","id":null}`, `{"provider":"s3","id":"invalid"}`,
			`{"provider":"s3","id":"00000000-0000-0000-0000-000000000000"}`,
			`{"provider":"s3","credentials":{"secret_access_key":"test-secret"}}`,
			strings.Replace(s3Body, `"test-token"`, `null`, 1),
			strings.Replace(s3Body, `"test-secret"`, `42`, 1),
			strings.Replace(s3Body, `"test-access"`, `"test-access","endpoint":"https://s3.us-east-1.amazonaws.com"`, 1),
			strings.Replace(r2Body, `"test-access"`, `"test-access","region":"auto"`, 1),
		} {
			storageResponse(t, b.request("POST", path, []byte(body)), 400, "", "invalid_storage")
		}
	}
	if probe.checks != 0 {
		t.Fatal("invalid request reached provider")
	}
}
