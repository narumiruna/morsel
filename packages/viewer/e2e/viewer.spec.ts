import { expect, type Locator, test } from "@playwright/test"

async function requireBoundingBox(locator: Locator, description: string) {
  const box = await locator.boundingBox()
  if (!box) throw new Error(`Expected ${description} to have a bounding box`)
  return box
}

const token = "A".repeat(43)
const gist = "7dbaf8170c7292354678069a9acb061f"
const content = `# Browser smoke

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
  await page.route(`**/v1/shares/${token}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        content,
        created_at: "2026-01-01T00:00:00Z",
        view_count: 1,
        views_remaining: 4,
      }),
    })
  })
})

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
    const reference = page.locator("a[data-footnote-ref]")
    await reference.click()
    await expect(page.locator(".footnotes li")).toBeInViewport()
    await page.locator("a[data-footnote-backref]").click()
    await expect(reference).toBeInViewport()
    if (reader !== "path") await expect(page).toHaveURL(new URL(destination, page.url()).href)
    expect(reads).toBe(1)
  })
}

test("loads Gist Markdown directly from GitHub without credentials", async ({ page }) => {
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
            content: "# Gist Charts",
            truncated: false,
          },
        },
      }),
    })
  })

  const response = await page.goto(`/gist/#${gist}`)
  expect(response).not.toBeNull()
  await expect(page.getByRole("heading", { name: "Browser Gist" })).toBeVisible()
  const fileSelector = page.getByRole("combobox", { name: "Markdown file" })
  await expect(fileSelector).toContainText("README.md")
  await fileSelector.click()
  await page.getByRole("option", { name: "charts.md" }).click()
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

  const theme = page.getByRole("combobox", { name: "Theme" })
  const themeRoot = page.locator(".morsel-theme")
  const portal = page.locator(".rt-SelectContent")
  for (const [label, mode, panelColor] of [
    ["Sepia", "sepia", "#fbf7ec"],
    ["Sage", "sage", "#f8fbf6"],
    ["Midnight", "midnight", "#14212b"],
  ] as const) {
    await page.getByRole("link", { name: "Settings", exact: true }).click()
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible()
    await theme.click()
    await page.getByRole("option", { name: label, exact: true }).click()
    await expect(themeRoot).toHaveAttribute("data-theme-mode", mode)
    for (const selector of [theme, page.getByRole("combobox", { name: "Mermaid style" })]) {
      await selector.click()
      await expect(portal).toBeVisible()
      await expect
        .poll(() =>
          portal.evaluate((element) =>
            getComputedStyle(element).getPropertyValue("--color-panel-solid").trim(),
          ),
        )
        .toBe(panelColor)
      await page.keyboard.press("Escape")
    }

    await page.goBack()
    await expect(page.getByRole("heading", { name: "First document" })).toBeVisible()
    await page.getByRole("combobox", { name: "Markdown file" }).click()
    await expect(portal).toBeVisible()
    await expect
      .poll(() =>
        portal.evaluate((element) =>
          getComputedStyle(element).getPropertyValue("--color-panel-solid").trim(),
        ),
      )
      .toBe(panelColor)
    await page.keyboard.press("Escape")
  }
  expect(requests).toBe(1)
})

for (const width of [1280, 375]) {
  for (const theme of ["light", "dark"]) {
    test(`Gist file picker fits ${width}px in ${theme} mode`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 800 })
      await page.addInitScript((mode) => localStorage.setItem("morsel-theme", mode), theme)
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
      const header = await requireBoundingBox(page.locator(".document-header"), "document header")
      const trigger = await requireBoundingBox(picker, "file picker trigger")
      expect(trigger.y).toBeGreaterThanOrEqual(header.y + header.height)
      expect(header.height).toBeLessThanOrEqual(width > 640 ? 100 : 150)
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
      const feedback = page.locator(".action-feedback")
      await expect(feedback).toBeEmpty()
      expect((await requireBoundingBox(feedback, "action feedback")).height).toBe(0)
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
      await page.getByRole("button", { name: "Download Markdown" }).click()
      await expect(page.getByRole("status")).toContainText("Download started")
      await expect(page.getByRole("status")).toBeVisible()
    })
  }
}

test("supports keyboard navigation at desktop and narrow widths", async ({ page }) => {
  const viewports = [
    { width: 1280, height: 800 },
    { width: 375, height: 667 },
  ]
  for (const [index, viewport] of viewports.entries()) {
    await page.setViewportSize(viewport)
    if (index === 0) await page.goto(`#/s/${token}`)
    else await page.reload()
    await expect(page.getByRole("heading", { name: "Browser smoke" })).toBeVisible()
    await page.keyboard.press("Tab")
    await expect(page.locator(":focus")).toBeVisible()
    await page.getByRole("button", { name: "Show raw Markdown" }).focus()
    await page.keyboard.press("Enter")
    await expect(page.locator(".raw-markdown")).toContainText("Browser smoke")
  }
})
