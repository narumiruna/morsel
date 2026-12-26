import { expect, type Page, test } from "@playwright/test"
import { checkAxe, expectAppearance, palettes } from "./appearance"

test.beforeEach(async ({ page }) => {
  await page.route("**/v1/account", (route) =>
    route.fulfill({ json: { authenticated: false, setup_required: false } }),
  )
})

const token = `${"P".repeat(42)}A`
const otherToken = "Q".repeat(43)
const content = `# Settings fixture

\`\`\`mermaid
flowchart LR
  A[Browser] --> B[Reader]
\`\`\``
const chart = `\`\`\`vega-lite
{
  "data": {"values": [{"label": "A", "value": 1}, {"label": "B", "value": 2}]},
  "mark": "bar",
  "encoding": {
    "x": {"field": "label", "type": "nominal"},
    "y": {"field": "value", "type": "quantitative"}
  }
}
\`\`\``
const share = {
  content,
  created_at: "2026-01-01T00:00:00Z",
  view_count: 1,
  views_remaining: 4,
}

async function mockShare(page: Page, shareToken = token, markdown = content) {
  await page.route(`**/v1/shares/${shareToken}`, (route) =>
    route.fulfill({ json: { ...share, content: markdown } }),
  )
}

async function openSettings(page: Page) {
  const link = page.getByRole("banner").getByRole("link", { name: "Settings", exact: true })
  await expect(link).toBeVisible()
  await link.click()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible()
}

function preference(page: Page, name: string) {
  return page.getByRole("radio", { name, exact: true })
}

async function selectPreference(page: Page, name: string) {
  const radio = preference(page, name)
  await radio.check()
  await expect(radio).toBeChecked()
}

function savedTheme(page: Page) {
  return page.evaluate(() => localStorage.getItem("morsel-theme"))
}

test("guest navigation distinguishes keyboard focus from the current page after Back", async ({
  page,
}) => {
  await page.goto("/settings")
  const header = page.getByRole("navigation", { name: "Main navigation" })
  const sections = page.getByRole("navigation", { name: "Settings sections" })
  const shares = header.getByRole("link", { name: "Shares" })
  const settings = header.getByRole("link", { name: "Settings" })
  const appearance = sections.getByRole("link", { name: "Appearance" })
  const keys = sections.getByRole("link", { name: "API keys" })

  await shares.focus()
  for (const link of [settings, appearance, keys]) {
    await page.keyboard.press("Tab")
    await expect(link).toBeFocused()
    await expect(link).toHaveCSS("outline-style", "solid")
  }
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL("/login?next=%2Fmanage%2Fapi-keys")
  await expect(settings).not.toHaveAttribute("aria-current", "page")
  await expect(settings).toHaveCSS("text-decoration-line", "none")
  await page.goBack()
  await expect(page).toHaveURL("/settings")
  for (const [current, ordinary] of [
    [settings, shares],
    [appearance, keys],
  ] as const) {
    await expect(current).toHaveAttribute("aria-current", "page")
    await expect(current).toHaveCSS("font-weight", "700")
    await expect(current).toHaveCSS("text-decoration-line", "underline")
    await expect(current).toHaveCSS("color", "rgb(27, 34, 45)")
    await expect(ordinary).not.toHaveAttribute("aria-current", "page")
    await expect(ordinary).toHaveCSS("color", "rgb(89, 101, 118)")
    await expect(ordinary).toHaveCSS("text-decoration-line", "none")
    await ordinary.hover()
    await expect(ordinary).toHaveCSS("text-decoration-line", "underline")
    await page.mouse.move(0, 0)
    await expect(ordinary).toHaveCSS("text-decoration-line", "none")
  }
})

test("loads and reloads guest preferences with only an account identity request", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.emulateMedia({ colorScheme: "light" })
  const apiRequests: string[] = []
  let releaseIdentity!: () => void
  const identityReady = new Promise<void>((resolve) => {
    releaseIdentity = resolve
  })
  await page.route("**/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname
    apiRequests.push(path)
    if (path === "/v1/account") {
      expect(route.request().method()).toBe("GET")
      await identityReady
      return route.fulfill({ json: { authenticated: false, setup_required: false } })
    }
    return route.fulfill({
      status: 401,
      json: { code: "unauthorized", message: "Authentication required" },
    })
  })

  await page.goto("/settings")
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible()
  const modes = page.getByRole("group", { name: "Mode", exact: true })
  const themes = page.getByRole("group", { name: "Theme", exact: true })
  for (const [group, names] of [
    [modes, ["System", "Light", "Dark"]],
    [themes, ["Minimal", "Drafting", "Gallery", "Reading"]],
  ] as const) {
    await expect(group).toBeVisible()
    const radios = group.getByRole("radio")
    await expect(radios).toHaveCount(names.length)
    for (const [index, name] of names.entries()) {
      await expect(radios.nth(index)).toHaveAccessibleName(name)
    }
  }
  await expect(page.getByRole("heading", { name: "Mermaid styles" })).toHaveCount(0)
  const header = page.getByRole("banner")
  await expect(header.getByRole("link", { name: "Settings", exact: true })).toBeVisible()
  await expect(header.getByRole("combobox")).toHaveCount(0)
  await expect(header.getByRole("button", { name: "Account", exact: true })).toHaveCount(0)

  await expect(page.getByRole("combobox")).toHaveCount(0)
  await expect(preference(page, "System")).toBeChecked()
  await expect(preference(page, "Minimal")).toBeChecked()
  await expect(modes.locator("legend")).toContainText("Light")
  await expectAppearance(page, "minimal", "system", "light")
  expect(await savedTheme(page)).toBeNull()
  const preview = page.getByRole("region", { name: "Theme preview" })
  await expect(preview.locator(".node > rect")).toHaveCount(3)
  const listBox = await themes.boundingBox()
  const previewBox = await preview.boundingBox()
  if (!listBox || !previewBox) throw new Error("Theme controls or preview missing")
  expect(listBox.x + listBox.width).toBeLessThanOrEqual(previewBox.x)
  await testInfo.attach("settings-desktop", {
    body: await page.screenshot({ animations: "disabled" }),
    contentType: "image/png",
  })

  await expect.poll(() => apiRequests).toContain("/v1/account")
  await selectPreference(page, "Reading")
  const saved = JSON.stringify({ theme: "reading", mode: "system" })
  expect(await savedTheme(page)).toBe(saved)
  const identity = page.waitForResponse("**/v1/account")
  releaseIdentity()
  expect((await identity).status()).toBe(200)
  await expect(page).toHaveURL(/\/settings$/)
  await expect(header.getByRole("button", { name: "Account", exact: true })).toHaveCount(0)
  await expect(page.getByRole("link", { name: "Invitations", exact: true })).toHaveCount(0)

  await page.reload()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible()
  await expect(preference(page, "Reading")).toBeChecked()
  await expect(preference(page, "System")).toBeChecked()
  await expectAppearance(page, "reading", "system", "light")
  await expect(preview).toContainText("Light")
  await page.emulateMedia({ colorScheme: "dark" })
  await expectAppearance(page, "reading", "system", "dark")
  await expect(modes.locator("legend")).toContainText("Dark")
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark")
  await expect(preview).toContainText("Reading")
  await expect(preview).toContainText("Dark")
  expect(await savedTheme(page)).toBe(saved)
  await page.reload()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(preference(page, "System")).toBeChecked()
  await expectAppearance(page, "reading", "system", "dark")
  expect([...new Set(apiRequests)]).toEqual(["/v1/account"])
})

test("tabs from Mode to Theme and saves each arrow-key selection immediately", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" })
  await page.addInitScript(() => localStorage.setItem("morsel-theme", "sage"))
  await page.goto("/settings")
  const preview = page.getByRole("region", { name: "Theme preview" })
  await page.getByRole("link", { name: "Security", exact: true }).press("Tab")
  await expect(preference(page, "Light")).toBeFocused()
  await expect(preference(page, "Reading")).toBeChecked()
  expect(await savedTheme(page)).toBe("sage")
  await page.keyboard.press("ArrowUp")
  await expect(preference(page, "System")).toBeFocused()
  await expect(preference(page, "System")).toBeChecked()
  await expect(preview).toContainText("Dark")
  expect(await savedTheme(page)).toBe(JSON.stringify({ theme: "reading", mode: "system" }))

  await page.keyboard.press("Tab")
  await expect(preference(page, "Reading")).toBeFocused()
  await page.keyboard.press("ArrowUp")
  await expect(preference(page, "Gallery")).toBeFocused()
  await expect(preference(page, "Gallery")).toBeChecked()
  await expect(preference(page, "System")).toBeChecked()
  await expect(preview).toContainText("Gallery")
  expect(await savedTheme(page)).toBe(JSON.stringify({ theme: "gallery", mode: "system" }))
})

for (const [label, mode, paper, accent, font] of palettes) {
  test(`${label} in ${mode} mode styles Settings, the preview and the reader`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 })
    await page.emulateMedia({ colorScheme: mode === "Light" ? "dark" : "light" })
    await mockShare(
      page,
      token,
      "# Reader\n\n[Link](/)\n\n> Note\n\n`Code`\n\n| Table |\n| --- |\n| Cell |\n\n```js\nconst 值 = 42 // 註解\n```",
    )
    await page.goto("/settings")
    await selectPreference(page, mode)
    await selectPreference(page, label)
    await expect(page.locator("html")).toHaveCSS("color-scheme", mode.toLowerCase())
    await expect(page.locator(".morsel-theme")).toHaveCSS("background-color", paper)
    await expect(page.getByRole("heading", { level: 1 })).toHaveCSS("font-family", font)

    await preference(page, mode).press("Tab")
    const theme = preference(page, label)
    await expect(theme).toBeFocused()
    const option = page.locator(".theme-option").filter({ has: theme })
    await expect(option).toHaveCSS("outline-color", accent)
    await expect(option).toHaveCSS("outline-style", "solid")
    const preview = page.getByRole("region", { name: "Theme preview" })
    await expect(preview).toContainText(label)
    await expect(preview).toContainText(mode)
    await expect(preview).toContainText("Classic")
    await expect(preview.getByRole("heading")).toHaveCSS("font-family", font)
    await expect(preview.getByRole("link")).toHaveCSS("color", accent)
    const svg = preview.locator(".preview-diagram svg")
    await expect(svg).toBeVisible()
    expect(
      await svg.evaluate((node) => {
        const figure = node.closest("figure")?.getBoundingClientRect()
        const chart = node.getBoundingClientRect()
        return figure && chart.left >= figure.left && chart.right <= figure.right
      }),
    ).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)

    await page.goto(`/s/${token}`)
    await expectAppearance(page, label.toLowerCase(), mode.toLowerCase())
    const article = page.getByRole("article")
    await expect(article.getByRole("heading")).toHaveCSS("font-family", font)
    await expect(article.getByRole("link")).toHaveCSS("color", accent)
    await expect(page.getByText("4 remaining", { exact: true })).toBeVisible()
    const surface = await article
      .locator("blockquote")
      .evaluate((node) => getComputedStyle(node).backgroundColor)
    expect(surface).not.toBe(paper)
    await expect(article.locator("p code")).toHaveCSS("background-color", surface)
    await expect(article.locator(".hljs-comment")).toBeVisible()
    await checkAxe(page)
    await expect(article.getByRole("columnheader")).toHaveCSS("background-color", surface)
    await page.getByRole("button", { name: "Show raw Markdown" }).click()
    await expect(page.locator(".raw-markdown")).toHaveCSS("background-color", surface)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  })
}

for (const [stored, theme, mode] of [
  ["minimal", "minimal", "light"],
  ["drafting", "drafting", "light"],
  ["gallery", "gallery", "light"],
  ["reading", "reading", "light"],
  ["system", "minimal", "system"],
  ["light", "minimal", "light"],
  ["dark", "minimal", "dark"],
  ["sepia", "gallery", "light"],
  ["sage", "reading", "light"],
  ["midnight", "drafting", "dark"],
] as const) {
  test(`reads the legacy ${stored} preference without rewriting it`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: mode === "dark" ? "light" : "dark" })
    await page.addInitScript((value) => localStorage.setItem("morsel-theme", value), stored)
    await page.goto("/")
    await expectAppearance(page, theme, mode, mode === "system" ? "dark" : mode)
    expect(await savedTheme(page)).toBe(stored)
  })
}

test("keeps preferences usable on Settings when the identity check is offline", async ({
  page,
}) => {
  const apiRequests: string[] = []
  await page.route("**/v1/**", (route) => {
    apiRequests.push(new URL(route.request().url()).pathname)
    return route.abort("internetdisconnected")
  })
  await page.goto("/settings")
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible()
  await expect.poll(() => apiRequests).toContain("/v1/account")
  await selectPreference(page, "Reading")
  await expect(page).toHaveURL(/\/settings$/)
  await expect(page.getByRole("button", { name: "Sign in with passkey" })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Account", exact: true })).toHaveCount(0)
  await expect(page.getByRole("link", { name: "Invitations", exact: true })).toHaveCount(0)
  await page.reload()
  await expect(preference(page, "Reading")).toBeChecked()
  await expect(page).toHaveURL(/\/settings$/)
  expect([...new Set(apiRequests)]).toEqual(["/v1/account"])
})

test("persists the theme and its Mermaid default across documents, routes, and reloads", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" })
  await mockShare(page)
  await mockShare(page, otherToken)
  await page.goto(`/s/${token}`)
  const diagram = page.locator(".mermaid-diagram")
  const expectReading = async () => {
    await expectAppearance(page, "reading", "system", "light")
    await expect(diagram.locator(".node > rect")).toHaveCount(2)
  }
  await expect(diagram).toBeVisible()

  await openSettings(page)
  await selectPreference(page, "Reading")
  expect(await page.evaluate(() => localStorage.getItem("morsel-mermaid-look"))).toBeNull()
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`/s/${token}$`))
  await expectReading()
  await page.reload()
  await expectReading()
  await page.goto(`/s/${otherToken}`)
  await expectReading()

  await openSettings(page)
  const theme = preference(page, "Reading")
  await expect(theme).toBeChecked()
  await page.reload()
  await expect(theme).toBeChecked()
  await selectPreference(page, "Dark")
  expect(await savedTheme(page)).toBe(JSON.stringify({ theme: "reading", mode: "dark" }))
  expect(await page.evaluate(() => localStorage.getItem("morsel-mermaid-look"))).toBeNull()
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`/s/${otherToken}$`))
  await expectAppearance(page, "reading", "dark")
  await expect(diagram).toBeVisible()
  await expect(diagram.locator(".node > rect")).toHaveCount(2)
})

test.describe("mobile Appearance", () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 800 } })

  test("places the preview below two columns of tap targets", async ({ page }, testInfo) => {
    await mockShare(page)
    await page.goto(`/s/${token}`)
    await expect(page.getByRole("heading", { name: "Settings fixture" })).toBeVisible()
    const settings = page.getByRole("banner").getByRole("link", { name: "Settings", exact: true })
    await expect(settings).toBeVisible()
    await settings.focus()
    await settings.press("Enter")
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible()

    const themes = page.getByRole("group", { name: "Theme", exact: true })
    const dark = preference(page, "Dark")
    const theme = preference(page, "Reading")
    await dark.tap()
    await theme.tap()
    await expect(dark).toBeChecked()
    await expect(theme).toBeChecked()
    const preview = page.getByRole("region", { name: "Theme preview" })
    await expect(preview).toContainText("Reading")
    await expect(preview).toContainText("Dark")
    await expect(preview.locator(".node > rect")).toHaveCount(3)
    const [first, second] = await themes
      .locator(".theme-option")
      .evaluateAll((labels) => labels.map((label) => label.getBoundingClientRect()))
    expect(first.top).toBe(second.top)
    expect(first.right).toBeLessThanOrEqual(second.left)
    const listBox = await themes.boundingBox()
    const previewBox = await preview.boundingBox()
    if (!listBox || !previewBox) throw new Error("Theme controls or preview missing")
    expect(listBox.y + listBox.height).toBeLessThanOrEqual(previewBox.y)
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    ).toBe(true)
    await testInfo.attach("settings-mobile", {
      body: await page.screenshot({ animations: "disabled", fullPage: true }),
      contentType: "image/png",
    })

    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`/s/${token}$`))
    await expectAppearance(page, "reading", "dark")
    await expect(page.locator(".mermaid-diagram .node > rect")).toHaveCount(2)
    await expect(settings).toBeVisible()
    await page.goForward()
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible()
    await expect(theme).toBeChecked()
    await expect(dark).toBeChecked()
  })
})

for (const width of [1280, 375]) {
  test(`keeps Mermaid and Vega-Lite toolbars square without selectors at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 })
    await mockShare(page, token, `${content}\n\n${chart}`)
    await page.goto(`/s/${token}`)
    await expect(page.locator(".diagram-card")).toHaveCount(2)
    await openSettings(page)
    await selectPreference(page, "Drafting")
    await selectPreference(page, "Dark")
    await page.goBack()
    await expect(page.locator(".diagram-card")).toHaveCount(2)
    await expect(page.locator(".mermaid-diagram .node > rect")).toHaveCount(2)
    await expect(page.locator(".vega-lite-chart svg")).toBeVisible()
    await expect(page.getByRole("combobox")).toHaveCount(0)
    await expect(page.locator(".morsel-theme")).toHaveAttribute("data-appearance", "dark")

    const actions = [
      "Zoom out",
      "Zoom in",
      "Fit to screen",
      "Reset zoom",
      "Fullscreen",
      "Show source",
      "Copy source",
      "Download SVG",
      "Download PNG",
    ]
    for (const card of await page.locator(".diagram-card").all()) {
      await expect(card).toHaveAttribute("aria-busy", "false")
      const controls = card.getByRole("group", { name: "Diagram controls" })
      await expect(controls.getByRole("button")).toHaveCount(actions.length)
      await expect(controls.locator("select, [role='combobox']")).toHaveCount(0)
      expect(
        await controls
          .getByRole("button")
          .evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label"))),
      ).toEqual(actions)
    }
    const sizes = await page.locator(".diagram-controls button").evaluateAll((buttons) =>
      buttons.map((button) => {
        const bounds = button.getBoundingClientRect()
        return { height: bounds.height, width: bounds.width }
      }),
    )
    expect(
      sizes.every(
        (size) => size.height >= 44 && size.width >= 44 && Math.abs(size.height - size.width) <= 1,
      ),
    ).toBe(true)
    expect(new Set(sizes.map((size) => size.width)).size).toBe(1)
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    ).toBe(true)
  })
}

for (const routeKind of ["path", "hash"] as const) {
  test(`does not consume another ${routeKind} share view through Settings and Back`, async ({
    page,
  }) => {
    let reads = 0
    await page.route(`**/v1/shares/${token}`, (route) => {
      reads += 1
      return reads === 1
        ? route.fulfill({ json: { ...share, views_remaining: 0 } })
        : route.fulfill({
            status: 410,
            json: { code: "view_limit_exhausted", message: "No views remaining" },
          })
    })
    const navigations: string[] = []
    page.on("request", (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        navigations.push(request.url())
      }
    })
    await page.goto(routeKind === "path" ? `/s/${token}` : `/#/s/${token}`)
    const documentURL = page.url()
    await expect(page.getByRole("heading", { name: "Settings fixture" })).toBeVisible()
    await expect(page.getByText("View 1", { exact: true })).toBeVisible()
    await expect(page.getByText("0 remaining", { exact: true })).toBeVisible()
    expect(reads).toBe(1)

    await openSettings(page)
    await selectPreference(page, "Dark")
    await page.goBack()
    await expect(page).toHaveURL(documentURL)
    await expect(page.getByRole("heading", { name: "Settings fixture" })).toBeVisible()
    await expect(page.locator(".mermaid-diagram .node > rect")).toHaveCount(2)
    await expect(page.getByText("View 1", { exact: true })).toBeVisible()
    await expect(page.getByText("0 remaining", { exact: true })).toBeVisible()
    await page.goForward()
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible()
    await page.goBack()
    await expect(page.getByRole("heading", { name: "Settings fixture" })).toBeVisible()
    expect(reads).toBe(1)
    expect(navigations).toHaveLength(1)
  })
}
