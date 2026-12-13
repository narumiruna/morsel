# Morsel change notes

Use `morsel` for server, app, and client changes. This is the only release target.
It maps to the root `package.json`, not an npm workspace.

With [changenote installed](../docs/development.md#releases), run these commands
from the repository root:

```sh
changenote add fix-share-rendering --patch morsel --message "Fix share rendering."
changenote status
```

Choose a unique note name. Use `--minor` for a feature or `--major` for a breaking
change. Commit the generated Markdown file with the code. If no release is
needed, do not create a note.

**Publish** prepares a version PR for pending notes. Review the root version,
lockfile, and changelog before merging. Use `npm run release:version` only for a
local preview. Do not run `npm run release` locally: it can push a tag.

See [release preparation](../docs/development.md#releases) and verify the
[maintenance requirements](../docs/deployment.md#multi-account-maintenance-upgrade)
before service deployment.
