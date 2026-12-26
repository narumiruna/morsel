# Morsel

Morsel is a small, self-hosted service for sharing Markdown and interactive HTML through revocable capability URLs. One Go service exposes the API and serves the React viewer from the same origin; PostgreSQL stores account data, share metadata and, by default, document content. Each account can store new share bodies in private Amazon S3 or Cloudflare R2 buckets instead.

- Open a share or GitHub Gist URL from the homepage, or try the bundled example.
- Sign in with a passkey to search your account's shares in `/manage/shares`, manage client keys in `/manage/api-keys`, and manage security in `/account`.
- Choose [Storage](docs/usage.md#storage-for-new-shares) in Settings to test a bucket or change where new shares go. To enable S3 and R2, set the server's [`ENCRYPTION_KEY`](docs/deployment.md#private-object-storage).
- As an admin, create one-use account invitation links in `/manage/invitations` and send them manually.
- Connect native MCP clients with passkey-backed OAuth and explicit consent, or keep using API keys.
- Create and revoke shares through REST or MCP, with optional expiration and view limits.
- [Upload self-contained HTML](docs/usage.md#share-interactive-html) from **Shares** or send `format: "html"` via REST or MCP. HTML fills the viewport. Select the movable **HTML tools** button for navigation and document actions. Inline scripts run in a sandbox.
- Render GitHub Flavored Markdown with syntax highlighting, KaTeX, Mermaid, and Vega-Lite charts.
- Use one header for navigation and Markdown actions. Switch GitHub Gist files below the header without storing them in Morsel.
- Opt in to Open Graph previews or Telegram Instant View articles.
- Choose [Minimal, Drafting, Gallery, or Reading](docs/viewer.md#settings) in Settings. Each theme can follow your device or stay light or dark.

## Quick start

Requirements: Docker with Compose and `openssl`. These steps are for a fresh database. For an existing deployment, use the [maintenance upgrade](docs/deployment.md#multi-account-maintenance-upgrade) instead.

```sh
POSTGRES_PASSWORD="$(openssl rand -hex 24)"
umask 077
cat > .env <<EOF
POSTGRES_PASSWORD=$POSTGRES_PASSWORD
MORSEL_ENVIRONMENT=development
MORSEL_URL=http://localhost:12647/
MORSEL_PORT=12647
EOF
export MORSEL_IMAGE=morsel:local
docker build --tag "$MORSEL_IMAGE" .
docker compose up --detach --wait --wait-timeout 120
docker compose ps
curl --fail http://127.0.0.1:12647/readyz
```

PostgreSQL needs no encryption key. To enable S3 or R2 on a fresh installation, run `openssl rand -hex 32` once. Set `ENCRYPTION_KEY` in `.env` to the 64 hexadecimal digits, back up the value separately, then recreate the service with `docker compose up --detach --no-deps --wait morsel`. If you already have saved bucket credentials, [reuse the original key](docs/deployment.md#private-object-storage).

Create a one-use operator token after the services and migrations are ready:

```sh
docker compose run --rm --no-deps --entrypoint /usr/local/bin/account morsel -kind setup
```

Open <http://localhost:12647/setup>, enter the token in the setup form within one hour, and enroll the first account's passkey. Setup creates an `admin`. Admins use **Invitations** to create a one-hour, one-use link and send it manually; the operator CLI can still issue raw invitation tokens. Every invitation creates a `user`; recipients cannot select a role. Neither role can manage another account's shares. Account display names need not be unique. Add a backup passkey. For REST scripts or API-key MCP clients, open **API keys** and create a client key. Copy the key when shown; it cannot be recovered. Export it as the **client-only** secret `MORSEL_API_KEY` for the curl examples below. Native OAuth MCP clients do not need an API key. Privileged share operations are rejected until setup; public share reads are unchanged.

New shares retain their original tokens in PostgreSQL so the signed-in account can copy or show its own saved links. No share-link encryption key is required. Database access or a backup exposes these tokens and their share URLs; protect both as secrets. See [share link storage](docs/deployment.md#share-link-storage) before upgrading an existing deployment.

The root [`compose.yaml`](compose.yaml) uses the explicitly built image, starts PostgreSQL, applies migrations, and binds Morsel to loopback. Keep `MORSEL_IMAGE=morsel:local` exported for later Compose commands. `.env` is ignored by Git; [`.env.example`](.env.example) contains no secrets. Keep the PostgreSQL password URL-safe because Compose interpolates it into a connection URL.

Stop without deleting data with `docker compose down`. **`docker compose down --volumes` deletes the local database.** It does not delete objects in the cloud. For public deployment or an existing database, see [deployment and configuration](docs/deployment.md#multi-account-maintenance-upgrade). Migrations 11 and 12 require a maintenance window with all old instances stopped. Migration 12 makes the oldest existing account (`created_at, id`) the admin and the rest users; verify that UUID on a restored production copy first. Migration 13 stores OAuth clients, requests, grants, and tokens; use the [OAuth upgrade and recovery procedure](docs/deployment.md#oauth-upgrade-rollback-and-restore). Migration 14 adds optional [object storage](docs/deployment.md#private-object-storage). [Migration 15](docs/deployment.md#interactive-html-upgrade) records the document format and keeps existing shares as Markdown. Implementation validation authorizes no production release.

## Create a share

With the UI-created API key exported as `MORSEL_API_KEY` in your client shell (never as server configuration):

```sh
curl --fail-with-body \
  -H "Authorization: Bearer $MORSEL_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"content":"# Hello\n\n$x^2$","expires_in":3600,"max_views":3}' \
  http://127.0.0.1:12647/v1/shares
```

The response contains a reader-facing `share_url` and an administrative `id` for revocation. **Anyone with the URL can read the share; every successful retrieval consumes a view.** See [using Morsel](docs/usage.md) for retrieval, revocation, previews, Instant View, Gists, and the TypeScript client. The [OpenAPI contract](packages/server/openapi.yaml) specifies the REST API.

## MCP clients

Use `/mcp` for stateless Streamable HTTP with JSON responses, without persistent sessions or SSE streams. Native clients can use OAuth Authorization Code with PKCE (`S256`), passkey login, and explicit consent. Pi can use a URL-only configuration:

```json
{
  "mcpServers": {
    "morsel": { "url": "https://morsel.narumi.dev/mcp" }
  }
}
```

Use an approved reachable deployment or a disposable [local endpoint](docs/usage.md#oauth-and-pi). The last production probe returned `/mcp` HTTP 404; this example is not a deployment-readiness claim. Pi must have no explicit `Authorization` header to use OAuth. Review the unverified app name, client ID, redirect host, account, resource, share permissions, and persistent access before approval. Revoke individual connections in **Connected apps** under `/account`.

Every MCP request validates either a short-lived OAuth access token or an existing UI-managed Bearer API key in PostgreSQL. API-key lifetimes, REST permissions, and recovery behavior are unchanged; the [custom-header alternative and curl examples](docs/usage.md#custom-header-configuration) remain available. Cookies cannot authorize MCP. OAuth tokens cannot authorize REST share writes or account management.

The tools are `create_share`, `get_share`, and `revoke_share`. Each successful `get_share` consumes one view, even for another account's share when its capability is valid. Never retrieve a new share to validate it or automatically retry creation or retrieval. See [MCP setup and local examples](docs/usage.md#mcp-clients) for headers, protocol versions, client configuration, and `tools/list` schemas. Production proxy and external-client acceptance require the [operator handoff](docs/deployment.md#mcp-routing-and-external-handoff).

## Documentation

- [Using Morsel](docs/usage.md): shares, MCP clients, previews, Telegram Instant View, Gists, and the TypeScript client.
- [Deployment and configuration](docs/deployment.md): environment variables, key rotation, production, backups, and rollback.
- [Design and security](docs/design.md): architecture, view semantics, and the security model.
- [Viewer features](docs/viewer.md): Mermaid and Vega-Lite controls and limits.
- [Development](docs/development.md): setup, tests, and migrations.
- [TypeScript client](packages/client/README.md) · [OpenAPI contract](packages/server/openapi.yaml)

## License

Morsel is available under the [GNU Affero General Public License version 3](LICENSE) (`AGPL-3.0`).
