import { readFile } from "node:fs/promises"
import { expect, type Locator, type Page, test } from "@playwright/test"
import { appearances, checkAxe, useAppearance } from "./appearance"

const token = "E".repeat(43)
const content = `<!doctype html>
<html lang="en"><head><title>Counter</title>
<style>body { min-height: 200vh } button { color: rgb(5, 60, 120) }</style></head>
<body><button>Count 0</button><output></output>
<script>
  let n = 0
  const button = document.querySelector("button")
  button.onclick = () => { button.textContent = "Count " + (++n) }
  const checks = [window.origin, document.referrer, document.baseURI]
  for (const read of [() => parent.document, () => top.location.href, () => document.cookie, () => localStorage]) {
    try { read(); checks.push("accessible") } catch { checks.push("blocked") }
  }
  fetch("/v1/account?from=preview").then(() => checks.push("requested"), () => checks.push("blocked"))
    .finally(() => { document.querySelector("output").textContent = JSON.stringify(checks) })
</script><img src="/preview-image">
</body></html>`

async function mockFinalView(page: Page) {
  let reads = 0
  const requests: string[] = []
  await page.route(/preview-image|from=preview/, (route) => {
    requests.push(route.request().url())
    return route.abort()
  })
  await page.route(`**/v1/shares/${token}`, (route) => {
    reads++
    return route.fulfill({
      json: {
        format: "html",
        content,
        created_at: "2026-01-01T00:00:00Z",
        view_count: 1,
        views_remaining: 0,
        expires_at: "2030-01-01T00:00:00Z",
      },
    })
  })
  return {
    reads: () => reads,
    requests,
    trigger: page.getByRole("button", { name: "HTML tools", exact: true }),
    panel: page.getByRole("dialog", { name: "HTML tools" }),
    wrapper: page.locator('iframe[title="Isolated HTML preview"]'),
  }
}

for (const appearance of appearances) {
  test(`HTML tools and badges are accessible in ${appearance}`, async ({ page }) => {
    await useAppearance(page, appearance)
    const { trigger, panel, reads } = await mockFinalView(page)
    await page.goto(`/s/${token}`)
    await trigger.click()
    await expect(panel).toContainText("0 remaining")
    await expect(panel).toContainText("Interactive HTML")
    await checkAxe(page)
    await panel.getByRole("button", { name: "Move left" }).click()
    await trigger.click()
    await expect(panel.getByRole("button", { name: "Move right" })).toBeVisible()
    await checkAxe(page)
    expect(reads()).toBe(1)
  })
}

async function bounds(locator: Locator) {
  return locator.evaluate((element) => element.getBoundingClientRect().toJSON())
}

test("HTML runs only in the opaque sandbox, with one public read", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await page.setViewportSize({ width: 1344, height: 760 })
  const { reads, trigger, panel, wrapper, requests } = await mockFinalView(page)
  const blockedImage = page.waitForEvent("requestfailed", (r) => r.url().endsWith("/preview-image"))
  const response = await page.goto(`/s/${token}`)
  expect(response?.headers()["content-security-policy"]).toContain("script-src 'self';")
  await expect(page.getByRole("banner")).toHaveCount(0)
  await expect(panel).toBeHidden()
  await expect(trigger).toHaveAttribute("aria-expanded", "false")
  await expect(trigger).toHaveCSS("width", "44px")
  await expect(trigger).toHaveCSS("height", "44px")
  expect(await wrapper.boundingBox()).toEqual({ x: 0, y: 0, width: 1344, height: 760 })
  const sandbox = wrapper.contentFrame().locator('iframe[title="Shared HTML document"]')
  await expect(sandbox).toHaveAttribute("sandbox", "allow-scripts")
  await expect(sandbox).toHaveAttribute("referrerpolicy", "no-referrer")
  const doc = sandbox.contentFrame()
  const button = doc.getByRole("button")
  await expect(button).toHaveCSS("color", "rgb(5, 60, 120)")
  await button.click()
  await expect(button).toHaveText("Count 1")
  await expect(doc.locator("output")).toHaveText(
    JSON.stringify([
      "null",
      "",
      new URL("/html-frame.html", page.url()).href,
      ...Array(5).fill("blocked"),
    ]),
  )
  expect((await blockedImage).failure()?.errorText).toBe("csp")
  expect(requests).toEqual([])
  await trigger.click()
  await expect(panel.getByRole("button", { name: "Show raw HTML" })).toBeFocused()
  await expect(panel).toBeVisible()
  await page.keyboard.press("Tab")
  await expect(panel.getByRole("button", { name: "Copy HTML" })).toBeFocused()
  await page.keyboard.press("Shift+Tab")
  await expect(panel.getByRole("button", { name: "Show raw HTML" })).toBeFocused()
  await expect(panel).toContainText("Interactive HTML")
  await expect(panel).toContainText("View 1")
  await expect(panel).toContainText("0 remaining")
  await expect(panel).toContainText("Expires")
  await expect(panel).toContainText("This page runs code from the author.")
  await expect(panel).toContainText("Do not enter sensitive information.")
  await expect(panel).toContainText("Downloaded HTML runs outside this sandbox.")
  for (const [name, href] of [
    ["Morsel home", "/"],
    ["Shares", "/manage/shares"],
    ["Settings", "/settings"],
  ]) {
    await expect(panel.getByRole("link", { name })).toHaveAttribute("href", href)
  }
  // A tap over the sandbox dismisses the panel without also activating the author button.
  await page.mouse.click(20, 18)
  await expect(trigger).toBeFocused()
  await expect(panel).toBeHidden()
  await expect(button).toHaveText("Count 1")

  const innerScroll = () => doc.locator("body").evaluate(() => window.scrollY)
  await page.mouse.move(500, 300)
  await page.mouse.wheel(0, 240)
  await expect.poll(innerScroll).toBeGreaterThan(0)
  const scroll = await innerScroll()
  await trigger.click()
  const initial = await bounds(panel)
  expect(initial.right).toBeLessThan((await bounds(trigger)).left)
  const status = panel.getByRole("status")
  await panel.getByRole("button", { name: "Copy HTML" }).click()
  await expect(status).toHaveText("HTML copied")
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(content)
  await panel.getByRole("button", { name: "Copy URL" }).click()
  await expect(status).toHaveText("URL copied")
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url())
  const pending = page.waitForEvent("download")
  await panel.getByRole("button", { name: "Download HTML" }).click()
  await expect(status).toHaveText("Download started")
  const download = await pending
  expect(download.suggestedFilename()).toBe("morsel.html")
  expect(await readFile(await download.path())).toEqual(Buffer.from(content))
  expect(await bounds(panel)).toEqual(initial)
  expect(await innerScroll()).toBe(scroll)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)
  await expect(button).toHaveText("Count 1")
  await expect(page).toHaveURL(`/s/${token}`)

  await panel.getByRole("button", { name: "Show raw HTML" }).click()
  await expect(page.locator("iframe")).toHaveCount(0)
  await expect(page.locator("pre code")).toHaveText(content)
  await expect(trigger).toBeFocused()
  await trigger.press("Enter")
  const render = panel.getByRole("button", { name: "Show rendered document" })
  await expect(render).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(trigger).toBeFocused()
  await trigger.click()
  await panel.getByRole("button", { name: "Copy HTML" }).click()
  await expect(status).toHaveText("HTML copied")
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(content)
  await render.click()
  await expect(panel).toBeHidden()
  await expect(button).toHaveText("Count 0")
  expect(reads()).toBe(1)
})

test("drag, keyboard movement and resize preserve the running document", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("morsel-theme", "system"))
  await page.emulateMedia({ colorScheme: "light" })
  const { trigger, panel, wrapper, reads } = await mockFinalView(page)
  await page.goto(`/s/${token}`)
  const counter = wrapper.contentFrame().frameLocator("iframe").getByRole("button")
  await counter.click()
  await page.emulateMedia({ colorScheme: "dark" })
  await expect(page.locator(".morsel-theme")).toHaveAttribute("data-appearance", "dark")
  await expect(counter).toHaveText("Count 1")
  const start = await bounds(trigger)
  await page.mouse.move(start.x + 15, start.y + 10)
  await page.mouse.down()
  await page.mouse.move(215, 160)
  await page.mouse.up()
  await expect(panel).toBeHidden()
  expect((await bounds(trigger)).x).toBeCloseTo(200, 0)
  expect((await bounds(trigger)).y).toBeCloseTo(150, 0)
  await trigger.press("ArrowRight")
  await trigger.press("ArrowDown")
  expect((await bounds(trigger)).x).toBeCloseTo(216, 0)
  expect((await bounds(trigger)).y).toBeCloseTo(166, 0)
  await trigger.press("Space")
  await expect(panel).toBeVisible()
  expect((await bounds(panel)).left).toBeGreaterThan((await bounds(trigger)).right)
  await page.keyboard.press("Escape")
  await expect(trigger).toBeFocused()
  await expect(trigger).toHaveCSS("outline-style", "solid")

  await page.mouse.move(232, 182)
  await page.mouse.down()
  await page.mouse.move(1, 1)
  await page.mouse.up()
  await trigger.press("ArrowUp")
  expect((await bounds(trigger)).top).toBeGreaterThan(0)
  const edge = await bounds(trigger)
  await page.mouse.move(edge.x + 20, edge.y + 20)
  await page.mouse.down()
  await page.mouse.move(edge.x + 23, edge.y + 20)
  await page.mouse.up()
  await expect(panel).toBeVisible()
  expect(await bounds(trigger)).toEqual(edge)
  await page.setViewportSize({ width: 320, height: 350 })
  await expect(panel).toBeInViewport({ ratio: 1 })
  await expect(trigger).toBeInViewport({ ratio: 1 })
  await panel.getByRole("button", { name: "Close HTML tools" }).click()
  await expect(trigger).toBeFocused()
  await expect(counter).toHaveText("Count 1")
  expect(reads()).toBe(1)
})

test.describe("touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })

  test("keeps the panel adjacent when a touch drag leaves no room on either side", async ({
    page,
  }) => {
    const { trigger, panel } = await mockFinalView(page)
    await page.goto(`/s/${token}`)
    const touch = await page.context().newCDPSession(page)
    for (const y of [430, 230]) {
      const start = await bounds(trigger)
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: start.x + 22, y: start.y + 22 }],
      })
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: 195, y }],
      })
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
      await expect(panel).toBeHidden()
      const button = await bounds(trigger)
      expect(button.left).toBeCloseTo(173, 0)
      await trigger.press("Enter")
      await expect(panel).toBeInViewport({ ratio: 1 })
      const box = await bounds(panel)
      expect(box.bottom <= button.top || box.top >= button.bottom).toBe(true)
      const raw = panel.getByRole("button", { name: "Show raw HTML" })
      await expect(raw).toBeFocused()
      await page.setViewportSize({ width: 568, height: 320 })
      await expect(raw).toBeInViewport({ ratio: 1 })
      await page.setViewportSize({ width: 390, height: 844 })
      await page.keyboard.press("Escape")
      await expect(trigger).toBeFocused()
    }
    await touch.detach()
  })

  test("tap to change sides and rotate without clipping tools", async ({ page }) => {
    const { trigger, panel, wrapper } = await mockFinalView(page)
    await page.goto(`/s/${token}`)
    await trigger.tap()
    await expect(panel).toBeInViewport({ ratio: 1 })
    await panel.getByRole("button", { name: "Move left" }).tap()
    await expect(panel).toBeHidden()
    expect((await bounds(trigger)).right).toBeLessThan(100)
    await trigger.tap()
    await page.setViewportSize({ width: 844, height: 390 })
    await expect(panel).toBeInViewport({ ratio: 1 })
    await panel.getByRole("button", { name: "Move right" }).tap()
    expect((await bounds(trigger)).left).toBeGreaterThan(700)
    await page.setViewportSize({ width: 320, height: 568 })
    await expect(trigger).toBeInViewport({ ratio: 1 })
    expect(await wrapper.boundingBox()).toEqual({ x: 0, y: 0, width: 320, height: 568 })
    await trigger.tap()
    await expect(panel).toBeInViewport({ ratio: 1 })
    expect((await bounds(panel)).right).toBeLessThan((await bounds(trigger)).left)
    await page.touchscreen.tap(5, 5)
    await expect(panel).toBeHidden()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  })
})

test("dismissal and copy work without native light dismiss or async clipboard", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await page.addInitScript(() => {
    Reflect.deleteProperty(HTMLDialogElement.prototype, "closedBy")
    navigator.clipboard.writeText = () => Promise.reject(new Error("Unavailable"))
  })
  const { trigger, panel } = await mockFinalView(page)
  await page.goto(`/s/${token}`)
  await trigger.click()
  await panel.evaluate((dialog) => dialog.removeAttribute("closedby"))
  const copy = panel.getByRole("button", { name: "Copy HTML" })
  await copy.click()
  await expect(panel.getByRole("status")).toHaveText("HTML copied")
  await expect(copy).toBeFocused()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(content)
  await page.mouse.click(10, 20)
  await expect(panel).toBeHidden()
  await expect(trigger).toBeFocused()
})

test("Raw stays keyboard accessible when the wrapper fails", async ({ page }) => {
  const { trigger, panel, reads } = await mockFinalView(page)
  await page.route("**/html-frame.html", (route) =>
    route.fulfill({ contentType: "text/html", body: "<p>Unavailable</p>" }),
  )
  await page.goto(`/s/${token}`)
  await expect(page.getByRole("alert")).toContainText("Preview unavailable")
  await page.keyboard.press("Tab")
  await expect(trigger).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(panel.getByRole("button", { name: "Show raw HTML" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(page.locator("pre code")).toHaveText(content)
  expect(reads()).toBe(1)
})

test("HTML syntax never activates a Markdown share", async ({ page }) => {
  await page.route(`**/v1/shares/${token}`, (route) =>
    route.fulfill({
      json: { content, created_at: "2026-01-01T00:00:00Z", view_count: 1 },
    }),
  )
  await page.goto(`/#/s/${token}`)
  await expect(page.getByRole("button", { name: "Show raw Markdown" })).toBeVisible()
  await expect(page.getByRole("button", { name: "HTML tools" })).toHaveCount(0)
  await expect(page.locator("iframe")).toHaveCount(0)
})
