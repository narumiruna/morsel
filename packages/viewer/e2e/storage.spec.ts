import { expect, test } from "@playwright/test"
import axe from "axe-core"

test("a signed-in owner can check and save a private R2 bucket, then return to PostgreSQL", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 800 })
  const owner = "10000000-0000-4000-8000-000000000001"
  const bucket = {
    id: "20000000-0000-4000-8000-000000000002",
    provider: "r2",
    region: "auto",
    bucket: "my-docs",
    endpoint: `https://${"ab".repeat(16)}.fedramp.r2.cloudflarestorage.com`,
  }
  const headers = { "X-Morsel-Account-ID": owner }
  const posts: unknown[] = []
  const urls: string[] = []
  page.on("request", (request) => urls.push(request.url()))
  let saved = false
  let active: string | null = null
  await page.route("**/v1/**", async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === "/v1/account")
      return route.fulfill({
        headers,
        json: {
          authenticated: true,
          setup_required: false,
          account_id: owner,
          display_name: "Owner",
          role: "user",
          csrf_token: "csrf",
          verification_required: false,
        },
      })
    if (request.method() === "POST") {
      const body = request.postDataJSON()
      expect(request.headers()["x-csrf-token"]).toBe("csrf")
      posts.push({ path, body })
      if (path === "/v1/account/storage/test") return route.fulfill({ headers, status: 204 })
      active = body.provider === "postgres" ? null : bucket.id
      if (active) saved = true
    }
    expect(path).toBe("/v1/account/storage")
    return route.fulfill({
      headers,
      json: { cloud_enabled: true, active_id: active, locations: saved ? [bucket] : [] },
    })
  })
  await page.goto("/settings")
  await expect(page.getByRole("button", { name: "Account" })).toBeVisible()
  const storage = page.getByRole("link", { name: "Storage" })
  await storage.click()
  await expect(page).toHaveURL(/\/manage\/storage$/)
  await expect(storage).toHaveAttribute("aria-current", "page")
  const local = page.getByRole("radio", { name: "PostgreSQL" })
  await expect(local).toBeChecked()
  await local.press("ArrowLeft")
  await expect(page.getByRole("radio", { name: "Cloudflare R2" })).toBeChecked()
  const testButton = page.getByRole("button", { name: "Test connection" })
  const save = page.getByRole("button", { name: "Save" })
  const endpoint = page.getByLabel(/R2 endpoint/)
  await expect(endpoint).toHaveAttribute("aria-invalid", "false")
  await page.getByLabel(/Bucket/).fill(bucket.bucket)
  await endpoint.fill("https://example.com")
  await page.getByLabel(/Access key ID/).fill("example-id")
  await page.getByLabel(/Secret access key/).fill("example-secret")
  await testButton.click()
  await expect(endpoint).toBeFocused()
  await expect(endpoint).toHaveAttribute("aria-invalid", "true")
  await expect(endpoint).toHaveAccessibleDescription(/Enter a valid/)
  expect(posts).toEqual([])
  await endpoint.fill(bucket.endpoint)
  await expect(endpoint).toHaveAttribute("aria-invalid", "false")
  await expect(endpoint).not.toHaveAccessibleDescription(/Enter a valid/)
  await page.evaluate(axe.source)
  const violations = await page.evaluate(async () => {
    const browserAxe = (window as unknown as { axe: typeof axe }).axe
    const result = await browserAxe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
    })
    return result.violations.map(({ id, nodes }) => ({
      id,
      targets: nodes.map((node) => node.target),
    }))
  })
  expect(violations).toEqual([])
  await testButton.click()
  await expect(page.getByText(/Connection successful/)).toBeVisible()
  await expect(testButton).toBeFocused()
  await expect(page.getByText(/Current storage/)).toContainText("PostgreSQL")
  await page.keyboard.press("Tab")
  await expect(save).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(page.getByText(/Current storage/)).toContainText(bucket.bucket)
  await expect(page.getByLabel(/Secret access key/)).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.reload()
  await expect(page.getByRole("radio", { name: "Cloudflare R2" })).toBeChecked()
  await local.click()
  await save.click()
  await expect(page.getByText(/Current storage/)).toContainText("PostgreSQL")
  const input = {
    provider: "r2",
    bucket: bucket.bucket,
    endpoint: bucket.endpoint,
    access_key_id: "example-id",
    secret_access_key: "example-secret",
  }
  expect(posts).toEqual([
    { path: "/v1/account/storage/test", body: input },
    { path: "/v1/account/storage", body: input },
    { path: "/v1/account/storage", body: { provider: "postgres" } },
  ])
  const retained = await page.evaluate(() =>
    JSON.stringify([history.state, localStorage, sessionStorage, document.body.innerHTML]),
  )
  for (const value of [input.access_key_id, input.secret_access_key]) {
    expect(retained).not.toContain(value)
    expect(urls.join(" ")).not.toContain(value)
  }
})
