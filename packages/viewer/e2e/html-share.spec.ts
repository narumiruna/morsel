import { expect, test } from "@playwright/test"

const token = "E".repeat(43)
const content = `<!doctype html>
<html lang="en"><head><title>Counter</title>
<style>button { color: rgb(5, 60, 120) }</style></head>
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

test("HTML runs only in the opaque sandbox, with one public read", async ({ page }) => {
  let reads = 0
  const requests: string[] = []
  await page.route(`**/v1/shares/${token}`, (route) => {
    reads++
    return route.fulfill({
      json: { format: "html", content, created_at: "2026-01-01T00:00:00Z", view_count: 1 },
    })
  })
  await page.route(/preview-image|from=preview/, (route) => {
    requests.push(route.request().url())
    return route.abort()
  })
  const blockedImage = page.waitForEvent("requestfailed", (r) => r.url().endsWith("/preview-image"))
  const response = await page.goto(`/s/${token}`)
  expect(response?.headers()["content-security-policy"]).toContain("script-src 'self';")
  const wrapper = page.frameLocator('iframe[title="Isolated HTML preview"]')
  const doc = wrapper.frameLocator('iframe[title="Shared HTML document"]')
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
  const download = page.waitForEvent("download")
  await page.getByRole("button", { name: "Download HTML" }).click()
  expect((await download).suggestedFilename()).toBe("morsel.html")
  await page.getByRole("button", { name: "Show raw HTML" }).click()
  await expect(page.locator("iframe")).toHaveCount(0)
  await expect(page.locator("pre code")).toHaveText(content)
  await page.getByRole("button", { name: "Show rendered document" }).click()
  await expect(button).toHaveText("Count 0")
  expect(reads).toBe(1)
})

test("HTML syntax never activates a Markdown share", async ({ page }) => {
  await page.route(`**/v1/shares/${token}`, (route) =>
    route.fulfill({
      json: { content, created_at: "2026-01-01T00:00:00Z", view_count: 1 },
    }),
  )
  await page.goto(`/#/s/${token}`)
  await expect(page.getByRole("button", { name: "Show raw Markdown" })).toBeVisible()
  await expect(page.locator("iframe")).toHaveCount(0)
})
