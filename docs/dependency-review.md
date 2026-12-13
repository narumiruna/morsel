# Dependency review

Reviewed for the Morsel v1 release candidate on 2026-09-16; the Goldmark review was added on 2026-09-17. The commands below document the original, pre-workspace layout. In the current layout, run `npm ci` and `npm audit --omit=dev --workspace @narumitw/morsel-viewer` from the repository root.

## Production licenses

The direct Go runtime modules use permissive licenses; Morsel is licensed under AGPL-3.0:

| Module | Version | License |
| --- | --- | --- |
| `github.com/go-chi/chi/v5` | 5.3.2 | MIT |
| `github.com/google/uuid` | 1.6.0 | BSD-3-Clause |
| `github.com/jackc/pgx/v5` | 5.11.0 | MIT |
| `github.com/oapi-codegen/runtime` | 1.7.0 | Apache-2.0 |
| `github.com/yuin/goldmark` | 1.8.2 | MIT |

All direct viewer runtime packages are MIT except DOMPurify, which is dual-licensed under MPL-2.0 or Apache-2.0. The Apache-2.0 option is compatible with distribution here. Transitive viewer packages report only MIT, Apache-2.0, BSD, ISC, BlueOak-1.0.0, CC0-1.0, Unlicense, MPL-2.0, and compatible dual-license expressions. No copyleft-only or unknown production license was found.

### OAuth dependencies

Fosite v0.49.0 still imports go-jose/v3. A version-specific `replace` in `packages/server/go.mod` uses [Atlassian’s Fosite fork at 3d51b7845c19](https://github.com/atlassian-forks/fosite/commit/3d51b7845c19f44401fa29161dc5d10ab2aff47b) with go-jose/v4 v4.1.9. Both use Apache-2.0. The import path and enabled OAuth flows are unchanged. When upstream releases a compatible version using go-jose/v4, remove the replacement and repeat the [OAuth checks](development.md#native-oauth-validation).

### Object storage dependencies

The private bucket client uses AWS SDK for Go v2 `v1.49.1`, `credentials` `v1.21.11`, `service/s3` `v1.118.1` and `smithy-go` `v1.30.0`. All four modules ship Apache-2.0 licenses. The client uses explicit credentials and a fixed HTTPS destination. SDK request logging and automatic SDK retries are disabled. No browser SDK or cloud configuration chain is required.

## Vulnerability evidence

```sh
cd api
go run golang.org/x/vuln/cmd/govulncheck@v1.8.0 ./...
# No vulnerabilities found.

cd viewer
npm audit --omit=dev
# found 0 vulnerabilities

docker run --rm -v /var/run/docker.sock:/var/run/docker.sock \
  aquasec/trivy:0.69.3 image --skip-version-check --scanners vuln \
  --severity HIGH,CRITICAL --exit-code 1 morsel:test
# Debian packages, /usr/local/bin/migrate, and /usr/local/bin/server: 0 findings.
```

The first container scan found Go standard-library vulnerabilities in the original Go 1.25.5 builder. The builder was upgraded to Go 1.26.6 and the image was rebuilt before the clean result above. DOMPurify was upgraded to 3.4.15, Mermaid was pinned to 11.17.2, and the lockfile's `lodash-es` was updated to 4.18.1 to resolve all production npm advisories.
