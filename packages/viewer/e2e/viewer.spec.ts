import { readFile } from "node:fs/promises"
import { expect, type Locator, type Page, test } from "@playwright/test"
import { appearances, checkAxe, expectAppearance, palettes, useAppearance } from "./appearance"

async function requireBoundingBox(locator: Locator, description: string) {
  const box = await locator.boundingBox()
  if (!box) throw new Error(`Expected ${description} to have a bounding box`)
  return box
}

async function expectReaderLayout(page: Page) {
  const banner = page.getByRole("banner")
  await expect(banner).toHaveCount(1)
  await expect(page.getByRole("heading", { name: "Morsel", exact: true })).toHaveCount(0)
  for (const name of ["Morsel home", "Shares", "Settings"]) {
    await expect(banner.getByRole("link", { name, exact: true })).toBeVisible()
  }
  await expect(banner.locator(".document-actions").getByRole("button")).toHaveCount(3)
  await expect(banner.getByRole("button", { name: "Copy link" })).toBeVisible()
  await expect(banner.getByRole("button", { name: "More" })).toHaveAttribute(
    "aria-expanded",
    "false",
  )
  const controls = banner.locator("a, button, .rt-Badge")
  for (const control of await controls.all()) {
    await expect(control).toBeInViewport({ ratio: 1 })
  }
  const width = await page.evaluate(() => document.documentElement.clientWidth)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  const main = await requireBoundingBox(page.getByRole("main"), "reader")
  expect(Math.abs(main.x * 2 + main.width - width)).toBeLessThan(2)
  if (width >= 1200) {
    expect(main.width).toBeLessThan(width)
    const rowsOverlap = await controls.evaluateAll((elements) => {
      const boxes = elements.map((element) => element.getBoundingClientRect())
      return Math.max(...boxes.map((box) => box.top)) < Math.min(...boxes.map((box) => box.bottom))
    })
    expect(rowsOverlap, "navigation, badges and actions share one row").toBe(true)
  }
}

async function expectMarkdownDownload(page: Page, filename: string, markdown: string) {
  const main = page.getByRole("main")
  const before = await requireBoundingBox(main, "reader")
  const pending = page.waitForEvent("download")
  await page.getByRole("banner").getByRole("button", { name: "More" }).click()
  await page.getByRole("menuitem", { name: "Download Markdown" }).click()
  const download = await pending
  const status = page.getByRole("banner").getByRole("status")
  await expect(status).toHaveText("Download started")
  await expect(status).toBeInViewport({ ratio: 1 })
  expect((await requireBoundingBox(main, "reader")).y).toBe(before.y)
  expect(download.suggestedFilename()).toBe(filename)
  expect(await readFile(await download.path())).toEqual(Buffer.from(markdown))
}

const token = "A".repeat(43)
const gist = "7dbaf8170c7292354678069a9acb061f"
const content = `# Browser smoke

[Plain](/example)

> [Quoted](/example)

| Feature | Works |
| --- | --- |
| GFM | yes |

Inline $x^2$.

\`\`\`go
package main

func main() {
  println("hello")
}
\`\`\`

\`\`\`mermaid
flowchart LR
  Browser --> API
\`\`\``

test.beforeEach(async ({ page }) => {
  await page.route("**/v1/account", (route) =>
    route.fulfill({ json: { authenticated: false, setup_required: false } }),
  )
  await page.route(`**/v1/shares/${token}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        content,
        created_at: "2026-01-01T00:00:00Z",
        view_count: 1,
        views_remaining: 0,
        expires_at: "2030-01-02T12:00:00Z",
      }),
    })
  })
})

for (const appearance of appearances) {
  test(`Markdown links and final view are accessible in ${appearance}`, async ({ page }) => {
    await useAppearance(page, appearance)
    await page.goto(`/s/${token}`)
    await expect(page.getByText("0 remaining", { exact: true })).toBeVisible()
    for (const name of ["Plain", "Quoted"]) {
      await expect(page.getByRole("link", { name })).toHaveCSS("text-decoration-line", "underline")
    }
    await checkAxe(page)
  })
}

for (const [format, shareToken] of [
  ["Base64URL", token],
  ["hex", "0123456789abcdef".repeat(4)],
] as const) {
  for (const prefix of ["/s/", "/#/s/"]) {
    test(`${format} ${prefix} links open directly and through homepage paste`, async ({ page }) => {
      const destination = `${prefix}${shareToken}`
      await page.route(`**/v1/shares/${shareToken}`, (route) =>
        route.fulfill({
          json: { content: "# Format fixture", created_at: "2026-01-01T00:00:00Z", view_count: 1 },
        }),
      )
      await page.goto(destination)
      await expect(page.getByRole("heading", { name: "Format fixture" })).toBeVisible()
      await expect(page.getByRole("banner")).not.toContainText("remaining")

      await page.goto("/")
      await page
        .getByLabel("Document URL", { exact: true })
        .fill(new URL(destination, page.url()).href)
      await page.getByRole("button", { name: "Open document", exact: true }).click()
      await expect(page.getByRole("heading", { name: "Format fixture" })).toBeVisible()
    })
  }
}

test("renders safely under the production CSP and uses one request", async ({ page }) => {
  let requests = 0
  page.on("request", (request) => {
    if (request.url().includes(`/v1/shares/${token}`)) requests += 1
  })
  const response = await page.goto(`/s/${token}`)
  expect(response).not.toBeNull()
  await expect(page.getByRole("heading", { name: "Browser smoke" })).toBeVisible()
  await expect(page.getByRole("table")).toBeVisible()
  await expect(page.locator(".katex")).toBeVisible()
  await expect(page.locator("pre code.hljs.language-go .hljs-keyword").first()).toContainText(
    "package",
  )
  const diagram = page.getByRole("img", { name: "Mermaid diagram", exact: true })
  await expect(diagram).toBeVisible()
  await expect(diagram.locator("svg text")).toContainText(["Browser", "API"])
  expect(requests).toBe(1)

  const blocked = await page.evaluate(async () => {
    try {
      await fetch("https://evil.invalid/must-be-blocked")
      return false
    } catch {
      return true
    }
  })
  expect(blocked).toBe(true)
  const headers = response?.headers() ?? {}
  expect(headers["content-security-policy"]).toContain("connect-src 'self'")
  expect(headers["content-security-policy"]).not.toContain("127.0.0.1:12647")
  expect(headers["referrer-policy"]).toBe("no-referrer")
})

test("preserves KaTeX SVG symbols without enabling authored SVG", async ({ page }) => {
  await page.route(`**/v1/shares/${token}`, (route) =>
    route.fulfill({
      json: {
        content: String.raw`$\sqrt{x}$

$\widehat{abc}$

$\overbrace{a+b}$

<svg onload="alert(1)"><path d="M0 0" /></svg>`,
        created_at: "2026-01-01T00:00:00Z",
        view_count: 1,
      },
    }),
  )
  await page.goto(`/s/${token}`)
  const symbols = page.locator(".katex-html svg")
  await expect(symbols).toHaveCount(5)
  for (const symbol of await symbols.all()) {
    await expect(symbol).toBeVisible()
    await expect(symbol).toHaveAttribute("viewBox", /\S/)
    await expect(symbol.locator("path")).toHaveAttribute("d", /\S/)
  }
  await expect(page.locator(".markdown-document > svg, [onload]")).toHaveCount(0)
})

for (const reader of ["path", "fragment", "gist"] as const) {
  test(`footnotes scroll in both directions in the ${reader} reader`, async ({ page }) => {
    const markdown = `A note[^1].\n\n${"Paragraph for scrolling.\n\n".repeat(100)}[^1]: Footnote text.`
    let reads = 0
    const endpoint =
      reader === "gist" ? `https://api.github.com/gists/${gist}` : `**/v1/shares/${token}`
    await page.route(endpoint, (route) => {
      reads += 1
      return route.fulfill({
        json:
          reader === "gist"
            ? { files: { "README.md": { filename: "README.md", content: markdown } } }
            : { content: markdown, created_at: "2026-01-01T00:00:00Z", view_count: reads },
      })
    })
    const destination =
      reader === "gist" ? `/gist/#${gist}` : reader === "fragment" ? `/#/s/${token}` : `/s/${token}`
    await page.goto(destination)
    if (reader === "gist") {
      const files = page.getByRole("group", { name: "Gist files" })
      await expect(files.getByText("README.md")).toBeVisible()
      await expect(files.getByText("1 file")).toBeVisible()
      await expect(files.getByRole("combobox")).toHaveCount(0)
    }
    await expect(page.getByRole("main")).toHaveAccessibleName(/\S/)
    const reference = page.locator("a[data-footnote-ref]")
    await reference.click()
    await expect(page.locator(".footnotes li")).toBeInViewport()
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
    await page.locator("a[data-footnote-backref]").click()
    await expect(reference).toBeInViewport()
    if (reader !== "path") await expect(page).toHaveURL(new URL(destination, page.url()).href)
    expect(reads).toBe(1)
  })
}

test("Gist actions follow keyboard selection in Raw without another GitHub request", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  const charts = "# Gist Charts\n\nGrowth → 25%\n"
  let requests = 0
  let authorization = ""
  await page.route(`https://api.github.com/gists/${gist}`, async (route) => {
    requests += 1
    authorization = route.request().headers().authorization ?? ""
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "Access-Control-Allow-Origin": "*" },
      body: JSON.stringify({
        files: {
          "README.md": {
            filename: "README.md",
            language: "Markdown",
            content: "# Browser Gist",
            truncated: false,
          },
          "charts.md": {
            filename: "charts.md",
            language: "Markdown",
            content: charts,
            truncated: false,
          },
        },
      }),
    })
  })

  const response = await page.goto(`/gist/#${gist}`)
  const readerURL = page.url()
  expect(response).not.toBeNull()
  await expect(page.getByRole("heading", { name: "Browser Gist" })).toBeVisible()
  const banner = page.getByRole("banner")
  await expect(banner.getByText("GitHub Gist")).toBeVisible()
  await expect(banner).not.toContainText(/View \d|remaining|Expires/)
  await expect(banner.getByRole("link", { name: "Open on GitHub" })).toHaveAttribute(
    "href",
    `https://gist.github.com/${gist}`,
  )
  const fileSelector = page.getByRole("combobox", { name: "Markdown file" })
  await expect(fileSelector).toContainText("README.md")
  await banner.getByRole("button", { name: "Show raw Markdown" }).click()
  await expect(page.locator(".raw-markdown")).toHaveText("# Browser Gist")
  const more = banner.getByRole("button", { name: "More" })
  const copy = page.getByRole("menuitem", { name: "Copy Markdown" })
  await more.click()
  await copy.click()
  await expect(banner.getByRole("status")).toHaveText("Markdown copied")
  await fileSelector.press("ArrowDown")
  await expect(page.getByRole("option", { name: "README.md" })).toBeFocused()
  await page.keyboard.press("End")
  await expect(page.getByRole("option", { name: "charts.md" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(fileSelector).toBeFocused()
  await expect(fileSelector).toContainText("charts.md")
  await expect(page.getByRole("main")).toHaveAccessibleName("charts.md")
  await expect(page.locator(".raw-markdown")).toHaveText(charts)
  expect(await banner.textContent()).not.toContain("Markdown copied")

  await more.click()
  await copy.click()
  await expect(banner.getByRole("status")).toHaveText("Markdown copied")
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(charts)
  await expectMarkdownDownload(page, "charts.md", charts)
  await banner.getByRole("button", { name: "Show rendered document" }).click()
  await expect(page.getByRole("heading", { name: "Gist Charts" })).toBeVisible()
  await banner.getByRole("button", { name: "Copy link" }).click()
  await expect(banner.getByRole("status")).toHaveText("Link copied")
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(readerURL)
  await banner.getByRole("link", { name: "Settings" }).click()
  await page.getByRole("radio", { name: "Gallery", exact: true }).check()
  await page.goBack()
  await expect(fileSelector).toContainText("charts.md")
  await expect(page.getByRole("heading", { name: "Gist Charts" })).toBeVisible()
  expect(requests).toBe(1)
  expect(authorization).toBe("")
  expect(response?.headers()["content-security-policy"]).toContain(
    "connect-src 'self' https://api.github.com",
  )
})

test("applies custom panel colors to portaled selectors", async ({ page }) => {
  let requests = 0
  await page.route(`https://api.github.com/gists/${gist}`, (route) => {
    requests += 1
    return route.fulfill({
      json: {
        files: {
          "01-first.md": {
            filename: "01-first.md",
            language: "Markdown",
            content: "# First document",
          },
          "02-second.md": {
            filename: "02-second.md",
            language: "Markdown",
            content: "# Second document",
          },
        },
      },
    })
  })
  await page.goto(`/gist/#${gist}`)
  await expect(page.getByRole("heading", { name: "First document" })).toBeVisible()

  const themeRoot = page.locator(".morsel-theme")
  const portal = page.locator(".rt-SelectContent")
  const panelColor = (locator: Locator) =>
    locator.evaluate((element) =>
      getComputedStyle(element).getPropertyValue("--color-panel-solid").trim(),
    )
  for (const [theme, mode] of palettes) {
    await page.getByRole("link", { name: "Settings", exact: true }).click()
    await page.getByRole("radio", { name: mode, exact: true }).check()
    await page.getByRole("radio", { name: theme, exact: true }).check()
    await expectAppearance(page, theme.toLowerCase(), mode.toLowerCase())
    const expected = await panelColor(themeRoot)
    expect(expected).not.toBe("")

    await page.goBack()
    await expect(page.getByRole("heading", { name: "First document" })).toBeVisible()
    await page.getByRole("combobox", { name: "Markdown file" }).click()
    await expect(portal).toBeVisible()
    await expect.poll(() => panelColor(portal)).toBe(expected)
    await page.keyboard.press("Escape")
  }
  expect(requests).toBe(1)
})

const readerViewports = [
  { width: 1344, height: 760 },
  { width: 390, height: 844 },
  { width: 320, height: 844 },
]

for (const viewport of readerViewports) {
  const { width } = viewport
  for (const mode of ["Light", "Dark"] as const) {
    test(`Gist file picker fits ${width}px in ${mode} mode`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await useAppearance(page, `Minimal-${mode}`)
      const filenames = [
        "01-flow-and-growth.md",
        "02-system-and-distribution.md",
        `03-${"long-filename-".repeat(8)}correlation.md`,
      ]
      await page.route(`https://api.github.com/gists/${gist}`, (route) =>
        route.fulfill({
          json: {
            files: Object.fromEntries(
              filenames.map((filename, index) => [
                filename,
                { filename, language: "Markdown", content: `# Document ${index + 1}` },
              ]),
            ),
          },
        }),
      )
      await page.goto(`/gist/#${gist}`)
      await expect(page.getByRole("heading", { name: "Document 1" })).toBeVisible()
      const picker = page.getByRole("combobox", { name: "Markdown file" })
      await expectReaderLayout(page)
      const header = await requireBoundingBox(page.getByRole("banner"), "reader header")
      const trigger = await requireBoundingBox(picker, "file picker trigger")
      expect(trigger.y).toBeGreaterThanOrEqual(header.y + header.height)
      const toolbar = await requireBoundingBox(
        page.getByRole("group", { name: "Gist files" }),
        "Gist files toolbar",
      )
      expect(toolbar.height).toBeLessThanOrEqual(60)
      const shortFilename = await requireBoundingBox(
        picker.locator(".gist-file-name"),
        "selected filename",
      )
      expect(trigger.width - shortFilename.width).toBeLessThanOrEqual(48)
      await expect(page.getByRole("group", { name: "Gist files" })).toContainText("3 files")
      await testInfo.attach("compact-header", {
        body: await page.screenshot({ animations: "disabled" }),
        contentType: "image/png",
      })

      await picker.focus()
      await page.keyboard.press("ArrowDown")
      const menu = page.getByRole("listbox")
      await expect(menu).toBeVisible()
      const menuBox = await requireBoundingBox(menu, "file picker menu")
      expect(menuBox.y).toBeGreaterThanOrEqual(trigger.y + trigger.height)
      expect(menuBox.x).toBeGreaterThanOrEqual(0)
      expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(width)
      expect(menuBox.width).toBeLessThanOrEqual(360)
      await testInfo.attach("file-picker", {
        body: await page.screenshot({ animations: "disabled" }),
        contentType: "image/png",
      })
      await expect(page.getByRole("option").first()).toBeFocused()
      await page.keyboard.press("End")
      await expect(page.getByRole("option").last()).toBeFocused()
      await page.keyboard.press("Enter")
      await expect(page.getByRole("heading", { name: "Document 3" })).toBeVisible()
      await expect(picker).toBeFocused()
      await expect(picker).toHaveAttribute("title", filenames[2])
      const filename = picker.locator(".gist-file-name")
      expect(await filename.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(
        true,
      )
      const filenameBox = await requireBoundingBox(filename, "truncated filename")
      const selectedTrigger = await requireBoundingBox(picker, "selected file picker trigger")
      expect(filenameBox.x + filenameBox.width).toBeLessThanOrEqual(
        selectedTrigger.x + selectedTrigger.width,
      )
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      await picker.click()
      await page.keyboard.press("Escape")
      await expect(menu).not.toBeVisible()
      await expect(picker).toBeFocused()
      await expectMarkdownDownload(page, filenames[2], "# Document 3")
    })
  }
}

test("one Markdown header keeps actions keyboard accessible across widths on the last view", async ({
  page,
}) => {
  let reads = 0
  page.on("request", (request) => {
    if (request.url().includes(`/v1/shares/${token}`)) reads += 1
  })
  await page.emulateMedia({ colorScheme: "dark" })
  await page.goto(`/#/s/${token}`)
  await expect(page.getByRole("heading", { name: "Browser smoke" })).toBeVisible()
  await expectAppearance(page, "minimal", "system", "dark")
  const banner = page.getByRole("banner")
  await expect(banner.getByText("View 1")).toBeVisible()
  await expect(banner.getByText("0 remaining")).toBeVisible()
  await expect(banner.getByText(/^Expires /)).toBeVisible()
  const more = banner.getByRole("button", { name: "More" })
  await more.press("ArrowDown")
  await expect(page.getByRole("menuitem", { name: "Copy Markdown" })).toBeFocused()
  await checkAxe(page)
  await page.keyboard.press("ArrowDown")
  await expect(page.getByRole("menuitem", { name: "Download Markdown" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(more).toBeFocused()
  for (const viewport of readerViewports) {
    await page.setViewportSize(viewport)
    await expectReaderLayout(page)
    await banner.getByRole("link", { name: "Settings" }).press("Tab")
    await expect(banner.getByRole("button", { name: "Show raw Markdown" })).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(page.locator(".raw-markdown")).toHaveText(content)
    await expectReaderLayout(page)
    const rendered = banner.getByRole("button", { name: "Show rendered document" })
    await expect(rendered).toBeFocused()
    if (viewport.width === 320) await expectMarkdownDownload(page, "morsel.md", content)
    await rendered.press("Enter")
    await expect(page.getByRole("heading", { name: "Browser smoke" })).toBeVisible()
  }
  expect(reads).toBe(1)
})

async function blockExampleAPIs(page: Page) {
  const requests: string[] = []
  await page.route(/\/v1\/|api\.github\.com/, (route) => {
    requests.push(route.request().url())
    return route.abort()
  })
  return requests
}

test("the Kyoto example downloads locally from the same reader header", async ({ page }) => {
  const requests = await blockExampleAPIs(page)
  await page.goto("/example?story=kyoto")
  await expect(page.getByRole("heading", { name: "Field notes: Kyoto" })).toBeVisible()
  const illustration = page.getByRole("img", { name: "Autumn in Kyoto" })
  await expect(illustration).toHaveAttribute("src", "/kyoto.webp")
  await expect
    .poll(() => illustration.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0)
  for (const viewport of readerViewports) {
    await page.setViewportSize(viewport)
    await expectReaderLayout(page)
  }
  const example = await readFile(new URL("../src/pages/example.md", import.meta.url), "utf8")
  await expectMarkdownDownload(page, "morsel-example.md", example)
  expect(requests).toEqual([])
})

test("the bundled schedule renders and downloads without an API request", async ({ page }) => {
  const errors: string[] = []
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text())
  })
  const requests = await blockExampleAPIs(page)
  await page.goto("/")
  await page.getByRole("link", { name: "Film schedule" }).click()
  await expect(page).toHaveURL(/\/example$/)
  await expect(page.getByRole("heading", { name: "字幕跑完，先別開燈" })).toBeVisible()
  for (const viewport of readerViewports) {
    await page.setViewportSize(viewport)
    await expectReaderLayout(page)
    await expect(page.locator(".vega-lite-chart svg")).toBeInViewport()
  }
  const example = await readFile(new URL("../src/pages/screening.md", import.meta.url), "utf8")
  await expectMarkdownDownload(page, "screening.md", example)
  await page.getByRole("heading", { name: "如果開場延誤了" }).scrollIntoViewIfNeeded()
  await expect(page.locator(".mermaid-diagram > svg")).toBeVisible()
  await expect(page.locator(".katex-display")).toBeVisible()
  await expect(page.locator("article details")).toHaveCount(0)
  await checkAxe(page)
  expect(errors).toEqual([])
  expect(requests).toEqual([])
})

test("the schedule links to a standalone calculator in the HTML reader", async ({ page }) => {
  const requests = await blockExampleAPIs(page)
  await page.goto("/example")
  await page.getByRole("link", { name: "開啟全頁互動試算器" }).click()
  await expect(page).toHaveURL(/\/example\?format=html$/)
  const frame = page.frameLocator(".html-preview").locator("iframe")
  await expect(frame).toHaveAttribute("sandbox", "allow-scripts")
  const calculator = frame.contentFrame()
  const result = calculator.getByRole("status")
  const fit = calculator.getByRole("button", { name: "自動調整導讀" })
  const delay = calculator.getByRole("slider", { name: "延後開場" })
  await expect(result).toContainText("趕得上")
  await calculator.getByRole("button", { name: "原訂 18 分鐘" }).click()
  await expect(result).toContainText("縮短 4 分鐘")
  await delay.fill("14")
  await fit.click()
  await expect(calculator.getByRole("slider", { name: "映前導讀" })).toHaveValue("0")
  await expect(result).toContainText("趕得上")
  await delay.fill("15")
  await expect(result).toContainText("安排接駁")
  await expect(fit).toBeDisabled()

  await page.getByRole("button", { name: "HTML tools" }).click()
  await page.getByRole("button", { name: "Show raw HTML" }).click()
  const html = await readFile(new URL("../src/pages/screening.html", import.meta.url), "utf8")
  await expect(page.locator(".raw-markdown")).toHaveText(html)
  await page.goBack()
  await expect(page.getByRole("article")).toBeVisible()
  expect(requests).toEqual([])
})
