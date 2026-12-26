# Viewer features

Morsel renders GitHub Flavored Markdown, syntax highlighting, KaTeX, Mermaid, and Vega-Lite charts. Authored HTML is disabled in Markdown and Gists. Markdown is sanitized before trusted math and syntax-highlighting renderers run; see the [security model](design.md#security-model).

## Markdown and GitHub Gists

One header combines navigation, view information and document actions. Use **Raw** to inspect the Markdown and **Rendered** to return to the article. **Copy link** copies the reader URL. In either mode, open **More** and select **Copy Markdown** or **Download Markdown** for the source. The header wraps on narrow screens and scrolls with the document.

For a Gist, the row below the header shows the filename and file count. If there are multiple Markdown files, choose one there. Copy and download use the selected file. **Open on GitHub** opens the original Gist.

The bundled film schedule at `/example` shows a Vega-Lite timeline, a table, KaTeX math, a Mermaid flowchart, highlighted JavaScript, and a task list. Use **Raw** to see the Markdown that produced them. **Field notes: Kyoto** at `/example?story=kyoto` shows a bundled image. None of the examples consumes a share view.

## Interactive HTML

Select **開啟全頁互動試算器** in the film schedule or open `/example?format=html` to adjust the start delay and introduction length in a full-page calculator. Use browser Back to return to the schedule if you followed its link.

For [HTML shares](usage.md#share-interactive-html), the public reader runs inline scripts inside a sandboxed frame. The page cannot read Morsel's cookies, account data or parent document. External scripts, stylesheets, images and API calls are blocked. Use inline CSS and scripts and embed assets as data URLs. Forms cannot submit, open popups or navigate the top page.

The sandbox fills the viewport and keeps the author's styles. Select the **HTML tools** ellipsis to open navigation, view information, warnings and document actions beside the button. Drag the button or focus it and use the arrow keys to move it. You can also select **Move left** or **Move right** in the panel. Press Escape or select outside the panel to close it. Moving the button or opening the panel does not restart the page.

**Raw** shows source without running it. Switching back to **Rendered** restarts the sandbox without using another view. Opening a downloaded HTML file locally bypasses the sandbox. Only do this for files you trust. The owner's Shares dialog always shows source.

## Settings

The main header links to **Morsel**, **Shares**, and **Settings**. Open **Settings** or visit `/settings` for **Appearance**, **API keys**, **Security**, and admin-only **Invitations**. Shares remains separate from Settings.

Reader preferences are public and need no account. Settings checks the current account to show the account menu and admin-only Invitations. Preferences remain available while this check is pending or fails. Account settings require sign-in.

In **Appearance**, choose a **Mode**, then a **Theme**. New readers start with **System** and **Minimal**.

- **System** follows your device’s light or dark appearance without changing the theme. The Mode heading shows the current appearance. Choose **Light** or **Dark** to keep the same appearance when the device changes.
- **Minimal** uses neutral colors and rounded corners. **Drafting** uses blue accents, square corners and monospace headings. **Gallery** uses warm colors and serif type. **Reading** uses green tones and wider line spacing. Each theme has light and dark colors.

Click or tap an option, or use Tab to move between the two groups and the arrow keys to change a selection. Changes apply immediately to the site, reader controls and a sample Markdown note with a Mermaid flowchart. The sample appears beside the controls, or below them on narrow screens. It does not open a share or use a view.

Morsel saves both choices in local storage for the same browser profile and origin. They do not change your Markdown or sync across devices. If storage is unavailable, changes apply only while the viewer remains open.

Previous settings still work. An existing choice of one of the four themes keeps its original light appearance. System, Light and Dark use Minimal with the corresponding mode. Sepia becomes Gallery Light, Sage becomes Reading Light, and Midnight becomes Drafting Dark. Morsel does not rewrite the saved value until you change a setting.

The theme selector appears only on Settings, not in the header or diagram toolbars. Diagram action buttons retain their square layout. Use browser Back to return to a document; its successful read remains cached for the page lifetime. Reloading a share starts a new read and can consume another view.

## Authentication and management

**Shares** uses `/manage/shares`. **Settings** groups `/manage/api-keys`, `/account` (Security), and admin-only `/manage/invitations` (Invitations) with the public preferences at `/settings`. These URLs are unchanged. Signed-out visits to private sections go to `/login`; private content and Settings section navigation stay hidden on authentication pages. Login shows a Passkey button and a link to `/recover`, not a recovery form.

Initial setup uses `/setup` only while the server reports that setup is required and creates an `admin`. Later accounts register as `user` at `/invite` with a one-use admin link or operator token. **Invitation token**, **Account name**, **Passkey name**, and **Create account** remain the registration labels; there is no role choice. Display names need not be unique; the account UUID is the stable identity. Neither role has access to other accounts' management data. Recovery at `/recover` uses an account-targeted operator token and a replacement passkey. It replaces that account's passkeys and invalidates its other sessions, but preserves its role and does not revoke its API keys or affect other accounts.

Authentication links preserve the destination in `?next=`. Only the four exact management paths above are accepted. Missing, repeated, or invalid values use `/manage/shares`. Setup, invitation registration, and recovery also return to this destination. Setup/recovery tokens and credentials belong in forms, never in URLs. Only invitation tokens can enter through `/invite#token=<43-character base64url token>`; no grant token is accepted in a query or path.

Automatic redirects replace the current history entry. Session expiry clears private UI state and sends the user to login with the current management destination. Successful logout goes to `/login` with Shares as the default destination. Failed logout reports an error without claiming success. Network failures during the initial account check on private pages show a retry control rather than a login form. Public reader preferences stay usable without a successful account check.

The Go server serves all four authentication paths on direct visits and refreshes. Configure reverse proxies to bypass caching for these paths, including query-string variants, as for management pages.

The account menu shows the current account identity. To switch accounts, log out, then select the intended passkey at login. A server-derived `X-Morsel-Account-ID` marker on successful private browser responses binds data to the authorized account; it is not a request selector. Missing or mismatched markers discard the response and refresh identity without replaying a mutation. Identity changes clear share lists, Markdown details, saved links, cursors, filters, confirmations, pending operations, one-time keys, and invitation links. Secret-free `BroadcastChannel` events invalidate other tabs after login, registration, recovery, and logout. Focus and visibility restoration also refresh identity. These checks supplement server authorization and CSRF validation; they do not replace them.

Management shows only the current account's shares. Public capability reads, previews, and Instant View remain available to anyone with a valid capability, regardless of the signed-in account. Public responses contain no account identity.

### Invitations

An authenticated `/v1/account` response includes the database `role` (`admin` or `user`); signed-out responses omit it. Admins see **Invitations** and the **Manage invitations** heading. Users do not see the entry, and direct visits show access denied without redirect loops. API keys alone, even admin-owned keys, cannot create invitations.

Select **Create invitation link**, complete fresh verification if requested, then use **Copy link** or the **Invitation link** textbox for manual copying. Copy success requires clipboard completion. A link is shown once; **Dismiss invitation link** is required before creating another. Navigation warns before discarding an undismissed link. The viewer keeps it only in section memory and clears it on exit, logout, identity change, role loss, or an obsolete response. Current-identity, role, and response-marker checks discard obsolete responses and prevent starting a clipboard write after detected account or permission loss. A native write already started while authorized cannot be cancelled; logout does not erase clipboard contents. Late acknowledgements do not report success or start another write. A failed or uncertain mutation is never replayed automatically; explicit retry can create a new independent link.

Admins manually deliver these forwardable bearer links. They expire after one hour and work once; there is no SMTP, email binding, person verification, invitation list, or revocation. Dismissal, issuer logout, and issuer recovery do not revoke them. Every recipient becomes a user, including operator-issued invitations. Role editing, user directories, and invitations that create admins are not available.

The viewer accepts exactly one unescaped, canonical 43-character base64url fragment token, rejects duplicate/unknown fields or malformed encoding, and immediately replaces the current history entry with clean `/invite` before redirects or shared navigation can retain it. The token stays only in invitation-flow memory, not `history.state`, `next`, local/session storage, IndexedDB, telemetry, or automatic clipboard copies. Back/Forward, rerenders, and route changes cannot restore it from shared state. The prefilled form requires explicit **Create account**; only the existing POST body sends the token. Opening the page or fetching a preview does not consume it. Submission, success, unmount, or account change clears it; reload or cancellation can require reopening the original link. Cancellation does not consume the grant.

Signed-in recipients see instructions to log out or use a private window, then reopen the original link. There is no silent registration, account switch, or invitation persistence across logout. Both invite begin and finish reject a valid signed-in session with `409 sign_out_required` without consuming the grant or overwriting the session. Expired/invalid cookies may proceed; database errors fail closed. Invalid, expired, used, or concurrently redeemed grants use the existing generic invalid-grant response.

Fragment cleanup cannot erase message previews, URL rewriting, retained external copies, or browser history copies made before cleanup. Real messaging behavior and supported physical passkeys remain deployment checks, not behavior established by virtual authenticators.

## Diagram viewer package

The frame and controls come from the npm package
[`@narumitw/diagram-viewer`](https://www.npmjs.com/package/@narumitw/diagram-viewer).
It provides a default viewer, composable controls, shared action bindings for
app-specific buttons, and a framework-independent browser core. Morsel retains
Mermaid sanitation, Vega resource policy, renderer lifecycles, theme selection,
and source/render limits. The package is developed and released in the separate
[diagram-viewer repository](https://github.com/narumiruna/diagram-viewer).

Morsel uses the classic toolbar for Mermaid diagrams and Vega-Lite charts. It keeps all controls above the graphic and avoids the Overview thumbnails, which require `blob:` images that Morsel's content security policy blocks.

## Mermaid diagram controls

Mermaid diagrams open fitted to the available space without upscaling. Use **Reset zoom** to restore a readable size, which may crop a large diagram, or **Fit to screen** to display the entire diagram. Pan by dragging or using the arrow keys. Zoom with the toolbar, `+`/`-`, or `Ctrl`/`Command` plus the mouse wheel. Press `0` to fit the diagram.

All [themes](#settings) use **Classic** by default. Morsel ignores the former Mermaid style preference. To override the default for a diagram, set `handDrawn: true` or `handDrawn: false` in the diagram’s `config` front matter. Morsel also honors legacy `look: handDrawn` and `look: classic` settings. The hand-drawn effect applies only to shapes that Mermaid supports.

Fullscreen uses the browser API when available and an in-page fallback otherwise. Inline one-finger gestures continue scrolling the document. In fullscreen, one finger pans and two fingers pan and zoom. Escape closes fallback fullscreen and returns focus to the control that opened it.

The toolbar can show or copy source, download sanitized SVG, and create a local PNG. There is no Copy SVG action. PNG output is limited to 8,192 pixels per dimension and 16 million pixels. Export never calls an external rendering service. Standalone Mermaid SVGs and PNGs use the background of the displayed diagram. Flowchart themes respect explicit node and link colors. Use the `ndv-emphasis` class to highlight a node with the theme's emphasis color. Sequence diagrams share the theme’s font and colors for participants, messages and notes. Other diagram types use their renderer’s colors and fonts. If an update fails, the viewer keeps the last successful SVG, frame and export background until a new render succeeds.

Diagrams near the viewport render on demand. Failed renders preserve their source and expose **Retry diagram**. Morsel allows up to 20 diagrams per document and 50 KiB of UTF-8 source per diagram. Morsel renders diagrams one at a time with Mermaid's `securityLevel: "strict"`. Mermaid 13 renders labels as SVG text. Morsel uses `@mermaid-js/plugin-hand-drawn` for the Hand-drawn style and sanitizes the SVG with DOMPurify.

## Vega-Lite charts

Fenced `vega-lite` blocks containing JSON render as SVG charts near the viewport and rerender for light and dark appearances. The site theme sets the frame and PNG background without replacing authored data colors. Charts use the same fit, zoom, pan, fullscreen, source, copy, SVG export, and PNG export controls as Mermaid diagrams. Morsel allows up to 20 charts per document, 20 repeated views per chart, and 50 KiB of UTF-8 source per chart.

Set `"width": "container"` at the top level of a single or layered chart to use the available width inside the viewer. The chart adjusts when you resize the window or enter fullscreen. Use a numeric height, such as `"height": 200`. A numeric width keeps the chart’s original layout when the viewer zooms to fit it.

Chart data must be inline. The viewer disables Vega-Lite external data, image, and link resources, expansive data generators and transforms, authored embed options, tooltips, and action menus.
