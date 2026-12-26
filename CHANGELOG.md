# @narumitw/morsel

## 0.10.0

### Minor Changes

- Try the film schedule at /example and open its interactive HTML calculator without creating a share.

## 0.9.0

### Minor Changes

- Select a theme in Appearance to see Markdown and Mermaid update immediately.

- Choose System, Light or Dark independently of the Minimal, Drafting, Gallery and Reading themes. Existing preferences map to the closest theme and mode.

- Use Classic for Mermaid diagrams in every theme unless the author specifies a style. Match flowcharts, sequence diagrams and diagram exports to the reader’s colors.

- Streamline opening a document, reading Markdown and finding a share on desktop and mobile.

## 0.8.0

### Minor Changes

- Default to Modern minimal and add Architectural drafting, Modern gallery, and Soft reading across Morsel, including diagram frames and Mermaid flowcharts. Keep saved preferences. Use one header for Markdown and Gists, and give HTML shares the full viewport with a movable tools button and an adjacent panel.

### Patch Changes

- Fix blank Vega-Lite charts that use `"width": "container"` so they fit the viewer as it resizes.

- Make the current page easier to spot, give Copy link less emphasis than Search shares, and improve contrast for sign-in links, Markdown links, HTML tools and share badges across themes.

## 0.7.0

### Minor Changes

- Share interactive, self-contained HTML through the web UI, REST API, MCP and TypeScript client. Existing shares remain Markdown.

## 0.6.0

### Minor Changes

- 6b23381: Let each account choose PostgreSQL, Amazon S3 or Cloudflare R2 for new shares in the web UI. Set `ENCRYPTION_KEY` on the server to enable S3 and R2.

### Patch Changes

- a1d0907: Update the diagram viewer to 0.5.0. Keep the classic toolbar and expose keyboard instructions separately from diagram and chart names.

## 0.5.0

### Minor Changes

- f2ebe11: Accept both Base64URL and lowercase hex share links while continuing to issue Base64URL links.

## 0.4.1

### Patch Changes

- 58bde0f: Update Vega Embed to 7.4.0 in the viewer.

## 0.4.0

### Minor Changes

- 336cb31: Extract a reusable diagram viewer workspace configured for public npm access.
  Provide composable React controls, shared action bindings, scoped styles, and a
  renderer-independent browser core.
  Keep Mermaid and Vega-Lite rendering in Morsel and preserve existing source,
  camera, fullscreen, and export controls.

### Patch Changes

- bdfd97c: Preserve keyboard focus on share pagination controls while loading and block repeated navigation.
- 527628e: Support diagram-viewer package changesets alongside repository changesets. Keep
  Morsel tags, container publication, and deployment separate from npm publication.

## 0.3.1

### Patch Changes

- 4341cb8: Fix Markdown math and footnote rendering, chart input and zoom controls, and account loading after failed logout.
- 0745513: Update Go dependencies and patch Go toolchains for GO-2026-6859.

## 0.3.0

### Minor Changes

- 362f181: Add a Settings page for saved themes and Mermaid styles while keeping diagram toolbars consistent.

### Patch Changes

- 1aa156e: Group Appearance, API keys, Security, and Invitations under Settings, and move Shares to the main navigation.

## 0.2.1

### Patch Changes

- 0311d7b: Update Mermaid and npm development dependencies.

## 0.2.0

### Minor Changes

- 143f0b7: Add Streamable HTTP MCP support.
- 0f8ee7e: Add native MCP OAuth with passkey consent, rotating refresh tokens, and connected-app revocation while preserving API-key clients.

## 0.1.2

### Patch Changes

- 94a54ec: Update KaTeX and viewer development dependencies.

## 0.1.1

### Patch Changes

- e336780: Automatically prepare Changesets version pull requests and publish one repository tag, container, and GitHub release without versioning or publishing npm workspaces.
