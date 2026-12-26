package api

import (
	"bytes"
	"net/http"
	"strings"
	"testing"

	"github.com/narumiruna/morsel/packages/server/internal/share"
	"github.com/narumiruna/morsel/packages/server/internal/testdb"
)

func TestHTMLShareCreation(t *testing.T) {
	f := mcpDBOpen(t)
	a := f.accounts[0]
	owner := storageSession(t, f, a.id)
	const accountPath = "/v1/account/shares"
	const content = "<title>Sales &amp; tax</title><script>document.title='test'</script>"
	body := mcpDBJSON(map[string]any{"format": "html", "content": content, "max_views": 1, "expires_in": 600})
	for header, status := range map[string]int{"Origin": 403, "X-CSRF-Token": 403, "Cookie": 401} {
		h := owner.Clone()
		h.Del(header)
		mcpDBStatus(t, f.do(t, a.keys[0], "POST", accountPath, body, h), status)
	}
	for _, invalid := range []string{
		`{"content":"x","format":null}`, `{"content":"x","format":"HTML"}`, `{"content":"x","format":"text"}`,
		`{"content":" ","format":"html"}`, `{"content":"x","format":"html","owner":"x"}`,
		`{"content":"x","format":"html","telegram_instant_view":true,"preview":{"title":"t","description":"d"}}`,
	} {
		mcpDBStatus(t, f.do(t, "", "POST", accountPath, invalid, owner), 400)
		mcpDBStatus(t, f.do(t, a.keys[0], "POST", "/v1/shares", invalid, nil), 400)
	}
	mcpDBStatus(t, f.do(t, "", "POST", accountPath, strings.Repeat("x", 8193), owner), 413)
	if testdb.Count(t, f.pool, "SELECT count(*) FROM shares") != 0 {
		t.Fatal("rejected request created a share")
	}

	for _, browser := range []bool{false, true} {
		var r mcpDBResponse
		if browser {
			r = f.do(t, "", "POST", accountPath, body, owner)
			if r.header.Get("Cache-Control") != "no-store" || r.header.Get("X-Morsel-Account-ID") != a.id.String() {
				t.Fatal("missing private response headers")
			}
		} else {
			r = f.do(t, a.keys[0], "POST", "/v1/shares", body, nil)
		}
		mcpDBStatus(t, r, http.StatusCreated)
		var created CreateShareResponse
		mcpDBUnmarshal(t, r.body, &created)
		if created.Format == nil || *created.Format != Html || created.ExpiresAt == nil {
			t.Fatal("expected expiring HTML share")
		}
		detail := f.do(t, "", "GET", accountPath+"/"+created.Id.String(), "", owner)
		mcpDBStatus(t, detail, 200)
		var doc share.AdminDetail
		mcpDBUnmarshal(t, detail.body, &doc)
		if doc.Label != "Sales & tax" || doc.Format != "html" || doc.Content != content {
			t.Fatal("owner detail lost HTML metadata or content")
		}
		token := mcpDBToken(t, created)
		page := f.do(t, "", "GET", "/s/"+token, "", nil)
		if bytes.Contains(page.body, []byte("document.title")) {
			t.Fatal("user code embedded into the app shell")
		}
		mcpDBViews(t, f, created.Id, 0)
		var read Share
		mcpDBSuccess(t, f.call(t, a.keys[0], "get_share", map[string]any{"token": token}, nil), &read)
		if read.Format == nil || *read.Format != Html || read.Content != content || read.ViewCount != 1 {
			t.Fatal("HTML read failed")
		}
		mcpDBStatus(t, f.do(t, "", "GET", "/v1/shares/"+token, "", nil), 410)
	}
	if _, err := f.pool.Exec(t.Context(), "UPDATE auth_sessions SET verified_at=clock_timestamp()-interval '13 hours'"); err != nil {
		t.Fatal(err)
	}
	mcpDBStatus(t, f.do(t, "", "POST", accountPath, body, owner), 403)
}
