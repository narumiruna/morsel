import { readFile } from "node:fs/promises"
import { expect, type Page, test } from "@playwright/test"

const token = `${"M".repeat(42)}A`
const spacer = Array.from(
  { length: 120 },
  (_, index) =>
    `Paragraph ${index}: enough text to keep the next diagram outside the preload margin.`,
).join("\n\n")
const content = `# Mermaid interactions

\`\`\`mermaid
flowchart LR
  A[Browser client] --> B[API gateway] --> C[Queue worker] --> D[Database storage] --> E[Audit service] --> F[Reader]
\`\`\`

\`\`\`mermaid
flowchart LR
  Broken -->
\`\`\`

${spacer}

\`\`\`mermaid
flowchart TD
  Start --> One --> Two --> Three --> Four --> Five --> Six --> Finish
\`\`\``

async function mockShare(page: Page, markdown = content) {
  await page.route(`**/v1/shares/${token}`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        content: markdown,
        created_at: "2026-01-01T00:00:00Z",
        view_count: 1,
        views_remaining: 4,
      }),
    }),
  )
}

async function setTheme(page: Page, value: string) {
  const documentURL = page.url()
  await page.getByRole("link", { name: "Settings", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible()
  await page.getByRole("radio", { name: value, exact: true }).check()
  await page.goBack()
  await expect(page).toHaveURL(documentURL)
  await page.getByRole("button", { name: "Show raw Markdown" }).scrollIntoViewIfNeeded()
  await expect(
    page.locator(".diagram-card").first().getByRole("img", { name: "Mermaid diagram" }),
  ).toBeVisible()
}

test.beforeEach(async ({ page }) => {
  await page.route("**/v1/account", (route) =>
    route.fulfill({ json: { authenticated: false, setup_required: false } }),
  )
  await mockShare(page)
})

test("fits, navigates, rerenders by theme, exports PNG, and stays local", async ({ page }) => {
  const externalRequests: string[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (url.hostname !== "127.0.0.1") externalRequests.push(request.url())
  })
  const response = await page.goto(`#/s/${token}`)
  const card = page.locator(".diagram-card").first()
  await expect(card.getByRole("img", { name: "Mermaid diagram" })).toBeVisible()
  const viewport = card.getByRole("region", { name: /Interactive Mermaid diagram/ })
  const stage = card.locator(".mermaid-diagram")

  await expect
    .poll(async () => {
      const view = await viewport.boundingBox()
      const diagram = await stage.boundingBox()
      return Boolean(
        view && diagram && diagram.width <= view.width + 1 && diagram.height <= view.height + 1,
      )
    })
    .toBe(true)

  await card.getByRole("button", { name: "Reset zoom" }).click()
  await expect(card.getByRole("button", { name: "Fit to screen" })).toBeVisible()
  const readableTransform = await stage.getAttribute("style")
  await viewport.focus()
  await viewport.press("+")
  await expect(card.getByLabel("Current zoom")).not.toHaveText("100%")
  await viewport.press("0")
  await expect(card.getByRole("button", { name: "Fit to screen" })).toBeVisible()

  for (let count = 0; count < 5; count += 1) {
    await card.getByRole("button", { name: "Zoom in" }).click()
  }
  const beforePan = await stage.getAttribute("style")
  const box = await viewport.boundingBox()
  if (!box) throw new Error("diagram viewport missing")
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 - 80, box.y + box.height / 2)
  await page.mouse.up()
  expect(await stage.getAttribute("style")).not.toBe(beforePan)
  expect(readableTransform).toContain("scale(1)")

  const diagramSvg = card.locator(".mermaid-diagram > svg")
  const lightSvg = await diagramSvg.evaluate((element) => element.outerHTML)
  await setTheme(page, "Dark")
  await expect(page.locator('[data-appearance="dark"]')).toBeVisible()
  await expect.poll(() => diagramSvg.evaluate((element) => element.outerHTML)).not.toBe(lightSvg)
  await expect(card.locator("script, foreignObject, [onload], a[href]")).toHaveCount(0)

  const downloadPromise = page.waitForEvent("download")
  await card.getByRole("button", { name: "Download PNG" }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe("mermaid-diagram.png")
  const path = await download.path()
  if (!path) throw new Error("PNG download missing")
  const png = await readFile(path)
  expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
  await expect(card.getByText("PNG download started.")).toBeVisible()

  expect(response?.headers()["content-security-policy"]).toContain("connect-src 'self'")
  expect(externalRequests).toEqual([])
})

for (const [theme, fill, radius, darkFill, darkPaper, darkInk] of [
  [
    "minimal",
    "rgb(40, 52, 66)",
    "12px",
    "rgb(214, 226, 239)",
    "rgb(22, 27, 34)",
    "rgb(232, 238, 246)",
  ],
  [
    "drafting",
    "rgb(226, 240, 253)",
    "0px",
    "rgb(25, 50, 77)",
    "rgb(16, 30, 47)",
    "rgb(212, 233, 255)",
  ],
  [
    "gallery",
    "rgb(153, 69, 39)",
    "1px",
    "rgb(231, 160, 123)",
    "rgb(33, 27, 24)",
    "rgb(246, 234, 222)",
  ],
  [
    "reading",
    "rgb(217, 237, 224)",
    "30px",
    "rgb(32, 56, 46)",
    "rgb(20, 36, 30)",
    "rgb(222, 238, 230)",
  ],
] as const) {
  test(`themes Classic flowcharts and preserves explicit colors in ${theme}`, async ({ page }) => {
    const source = `%%{init: {"look":"classic"}}%%
graph LR
  A --> B --> C --> D --> E
  class B,C,D,E ndv-emphasis
  style E fill:#ffffff
  classDef custom fill:#00ddff,color:#bb0011,stroke:#008877
  class C custom
  style D fill:#004411,stroke:#008877,color:#dd8800
  linkStyle 0 stroke:#665500`
    await mockShare(
      page,
      `\`\`\`mermaid\n${source}\n\`\`\`\n\n\`\`\`mermaid\nsequenceDiagram\nAlice->>Bob: Hello\n\`\`\``,
    )
    await page.emulateMedia({ colorScheme: "light" })
    await page.addInitScript(
      (theme) => localStorage.setItem("morsel-theme", JSON.stringify({ theme, mode: "system" })),
      theme,
    )
    await page.goto(`#/s/${token}`)
    const cards = page.locator(".diagram-card")
    await expect(cards).toHaveCount(2)
    for (const card of await cards.all()) {
      await expect(card).toHaveAttribute("data-ndv-theme", theme)
    }
    const flow = cards.first().locator(".mermaid-flowchart")
    const id = await flow.getAttribute("id")
    expect(await flow.locator("style").textContent()).toContain(`#${id} {`)
    await expect(flow.locator('.node[data-id="A"] rect')).toHaveCSS("rx", radius)
    await expect(flow.locator('.node[data-id="B"] rect')).toHaveCSS("fill", fill)
    await expect(flow.locator('.node[data-id="C"] rect')).toHaveCSS("fill", "rgb(0, 221, 255)")
    await expect(flow.locator('.node[data-id="C"] text')).toHaveCSS("fill", "rgb(187, 0, 17)")
    await expect(flow.locator('.node[data-id="D"] rect')).toHaveCSS("fill", "rgb(0, 68, 17)")
    await expect(flow.locator('.node[data-id="D"] rect')).toHaveCSS("stroke", "rgb(0, 136, 119)")
    await expect(flow.locator('.node[data-id="E"] rect')).toHaveCSS("fill", "rgb(255, 255, 255)")
    const label = await flow
      .locator('.node[data-id="A"] text')
      .evaluate((node) => getComputedStyle(node).fill)
    await expect(flow.locator('.node[data-id="E"] text')).toHaveCSS("fill", label)
    await expect(flow.locator(".edgePaths path").first()).toHaveCSS("stroke", "rgb(102, 85, 0)")
    const sequence = cards.last().locator(".mermaid-sequence")
    await expect(sequence).toContainText("Hello")
    expect(await sequence.textContent()).not.toContain("ndv-emphasis")

    await page.emulateMedia({ colorScheme: "dark" })
    for (const card of await cards.all()) {
      await expect(card).toHaveCSS("background-color", darkPaper)
      const viewport = card.locator(".diagram-viewport")
      if (theme === "drafting") {
        // Drafting overlays a transparent grid on the card's paper.
        await expect(viewport).toHaveCSS("background-color", "rgba(0, 0, 0, 0)")
        await expect(viewport).toHaveCSS("background-image", /linear-gradient/)
      } else {
        await expect(viewport).toHaveCSS("background-color", darkPaper)
      }
      await expect(card.locator(".diagram-controls")).toHaveCSS("color", darkInk)
    }
    await expect(flow.locator('.node[data-id="A"] rect')).toHaveCSS("rx", radius)
    await expect(flow.locator('.node[data-id="A"] text')).toHaveCSS("fill", darkInk)
    await expect(flow.locator('.node[data-id="B"] rect')).toHaveCSS("fill", darkFill)
    await expect(flow.locator('.node[data-id="B"] text')).toHaveCSS(
      "fill",
      theme === "minimal" || theme === "gallery" ? darkPaper : darkInk,
    )
    await expect(flow.locator('.node[data-id="C"] rect')).toHaveCSS("fill", "rgb(0, 221, 255)")
    await expect(flow.locator('.node[data-id="D"] text')).toHaveCSS("fill", "rgb(221, 136, 0)")
    await expect(flow.locator(".edgePaths path").first()).toHaveCSS("stroke", "rgb(102, 85, 0)")
    await expect(sequence.locator(".messageText")).toHaveCSS("fill", darkInk)
    await expect(sequence.locator(".actor-top text").first()).toHaveCSS("fill", darkInk)
    await cards.first().getByRole("button", { name: "Show source" }).click()
    expect(await cards.first().locator("pre > code").textContent()).toBe(source)
  })
}

async function imageCorner(page: Page, dataUrl: string) {
  return page.evaluate(async (url) => {
    const image = new Image()
    image.src = url
    await image.decode()
    const context = document.createElement("canvas").getContext("2d")
    if (!context) throw new Error("Canvas unavailable")
    context.drawImage(image, 0, 0)
    return Array.from(context.getImageData(0, 0, 1, 1).data)
  }, dataUrl)
}

for (const [mode, emphasis, paper, cornerColor] of [
  ["light", "#994527", "#fcfaf5", [252, 250, 245, 255]],
  ["dark", "#e7a07b", "#211b18", [33, 27, 24, 255]],
] as const) {
  test(`exports self-contained SVG and matching PNG paper for diagrams and charts in ${mode}`, async ({
    page,
  }) => {
    await mockShare(
      page,
      [
        "```mermaid\nflowchart LR\nA-->B-->C\nclass B,C ndv-emphasis\nstyle C fill:#ffffff\n```",
        '```vega-lite\n{"data":{"values":[{"x":1}]},"mark":"point","width":100,"height":100}\n```',
      ].join("\n\n"),
    )
    await page.addInitScript(
      (mode) => localStorage.setItem("morsel-theme", JSON.stringify({ theme: "gallery", mode })),
      mode,
    )
    await page.goto(`#/s/${token}`)
    const card = page.locator(".diagram-card").filter({ has: page.locator(".mermaid-diagram") })
    const id = await card.locator(".mermaid-flowchart").getAttribute("id")
    const svgDownload = page.waitForEvent("download")
    await card.getByRole("button", { name: "Download SVG" }).click()
    const svgFile = await svgDownload
    const svg = await readFile(await svgFile.path(), "utf8")
    expect(svg).toContain(`id="${id}"`)
    expect(svg).toContain(`#${id} {`)
    expect(svg).toContain(emphasis)
    expect(svg).toContain(`background-color: ${paper}`)
    expect(
      await imageCorner(page, `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`),
    ).toEqual(cornerColor)
    expect(svg).toContain("Georgia")
    const exported = await page.evaluate((markup) => {
      const frame = document.createElement("iframe")
      document.body.append(frame)
      const doc = frame.contentDocument as Document
      doc.body.innerHTML = markup
      const color = (id: string) =>
        getComputedStyle(doc.querySelector(`.node[data-id="${id}"] text`) as Element).fill
      const labels = [color("A"), color("B"), color("C")]
      frame.remove()
      return labels
    }, svg)
    // Mermaid supplies a contrasting label for the authored white node in dark mode.
    expect(exported[2]).toEqual(mode === "dark" ? "rgb(0, 0, 0)" : exported[0])
    expect(exported[1]).not.toEqual(exported[0])
    expect(svg).not.toMatch(/<script|foreignObject|onload=/i)

    for (const viewer of [card, page.locator(".vega-lite-card")]) {
      const pngDownload = page.waitForEvent("download")
      await viewer.getByRole("button", { name: "Download PNG" }).click()
      const pngFile = await pngDownload
      const png = await readFile(await pngFile.path())
      const corner = await imageCorner(page, `data:image/png;base64,${png.toString("base64")}`)
      expect(corner).toEqual(cornerColor)
    }
  })
}

test("keeps Classic across themes without replacing an authored look", async ({ page }) => {
  const sources = [
    "---\nconfig:\n  flowchart:\n    look: handDrawn\n---\nflowchart LR\nA-->B\nclass B ndv-emphasis",
    '%%{init: {"handDrawn":false,"look":"classic","flowchart":{"look":"classic"}}}%%\nflowchart LR\nC-->D',
  ] as const
  const diagrams = sources.map((source) => `\`\`\`mermaid\n${source}\n\`\`\``).join("\n\n")
  await mockShare(page, `${diagrams}\n\n${spacer}\n\n\`\`\`mermaid\nflowchart LR\nE-->F\n\`\`\``)
  await page.addInitScript(() => localStorage.setItem("morsel-mermaid-look", "classic"))
  await page.goto(`#/s/${token}`)
  const cards = page.locator(".diagram-card")
  const first = cards.first()
  const second = cards.nth(1)
  await expect(cards).toHaveCount(2)
  await expect(first.locator(".node:has(path)")).toHaveCount(2)
  await expect(first.locator(".ndv-emphasis text")).toHaveCSS("fill", "rgb(35, 45, 56)")
  await expect(first.locator(".ndv-emphasis text")).toHaveCSS("font-weight", "700")
  await expect(second.locator(".node > rect")).toHaveCount(2)

  await setTheme(page, "Reading")
  await expect(first.locator(".node:has(path)")).toHaveCount(2)
  await expect(second.locator(".node > rect")).toHaveCount(2)
  await page.reload()
  await expect(first.locator(".node:has(path)")).toHaveCount(2)
  await expect(second.locator(".node > rect")).toHaveCount(2)

  await first.getByRole("button", { name: "Show source" }).click()
  await expect(first.locator("pre > code")).toHaveText(sources[0])
  await first.getByRole("button", { name: "Show diagram" }).click()
  await page.getByLabel("Waiting to render Mermaid diagram").scrollIntoViewIfNeeded()
  await expect(cards).toHaveCount(3)
  const unstyled = cards.last()
  await expect(unstyled.locator(".node > rect")).toHaveCount(2)

  const svgPromise = page.waitForEvent("download")
  await first.getByRole("button", { name: "Download SVG" }).click()
  const svg = await svgPromise
  const svgPath = await svg.path()
  if (!svgPath) throw new Error("SVG download missing")
  const outline = await first.locator(".node path").first().getAttribute("d")
  if (!outline) throw new Error("Hand-drawn outline missing")
  expect(await readFile(svgPath, "utf8")).toContain(outline)
  const pngPromise = page.waitForEvent("download")
  await first.getByRole("button", { name: "Download PNG" }).click()
  const png = await pngPromise
  const pngPath = await png.path()
  if (!pngPath) throw new Error("PNG download missing")
  expect([...(await readFile(pngPath)).subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])

  await setTheme(page, "Dark")
  await expect(page.locator('[data-appearance="dark"]')).toBeVisible()
  await page.getByText(/^Paragraph 119:/).scrollIntoViewIfNeeded()
  await expect(cards).toHaveCount(3)
  for (const card of [first, second, cards.last()]) {
    await expect(card).toHaveAttribute("aria-busy", "false")
  }
  await expect(first.locator(".node:has(path)")).toHaveCount(2)
  await expect(second.locator(".node > rect")).toHaveCount(2)
  await expect(cards.last().locator(".node > rect")).toHaveCount(2)
})

test("honors legacy Classic directives and diagram-specific overrides", async ({ page }) => {
  const sources = [
    '---\nconfig:\n  look: handDrawn\n---\n%%{init: {"look":"classic"}}%%',
    '---\nconfig:\n  flowchart:\n    look: handDrawn\n---\n%%{init: {"flowchart":{"look":"classic"}}}%%',
    '---\nconfig:\n  flowchart:\n    look: handDrawn\n---\n%%{init: {"look":"classic"}}%%',
  ]
  await mockShare(
    page,
    sources.map((source) => `\`\`\`mermaid\n${source}\nflowchart LR\nA-->B\n\`\`\``).join("\n\n"),
  )
  await page.goto(`#/s/${token}`)
  const diagrams = page.locator(".mermaid-diagram")
  await expect(diagrams.nth(0).locator(".node > rect")).toHaveCount(2)
  await expect(diagrams.nth(1).locator(".node > rect")).toHaveCount(2)
  await expect(diagrams.nth(2).locator(".node:has(path)")).toHaveCount(2)
})

test("defers distant diagrams and preserves invalid source across retry", async ({ page }) => {
  await page.goto(`#/s/${token}`)
  await expect(page.locator(".diagram-card")).toHaveCount(1)
  const error = page.getByRole("alert")
  await expect(error).toContainText("This Mermaid diagram could not be rendered.")
  await error.getByText("Show diagram source").click()
  await expect(error).toContainText("Broken -->")
  await error.getByRole("button", { name: "Retry diagram" }).click()
  await expect(page.getByRole("alert")).toContainText("Broken -->")

  const waiting = page.getByLabel("Waiting to render Mermaid diagram")
  await expect(waiting).toBeAttached()
  await waiting.scrollIntoViewIfNeeded()
  await expect(page.locator(".diagram-card")).toHaveCount(2)
  await expect(
    page.locator(".diagram-card").last().getByRole("img", { name: "Mermaid diagram" }),
  ).toBeVisible()
})

for (const width of [375, 1280]) {
  test(`keeps wide and tall diagrams reachable in light and dark at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(`#/s/${token}`)
    for (const appearance of ["Light", "Dark"] as const) {
      await setTheme(page, appearance)
      await expect(page.locator(`[data-appearance="${appearance.toLowerCase()}"]`)).toBeVisible()
      await page.getByText(/^Paragraph 119:/).scrollIntoViewIfNeeded()
      await expect(page.locator(".diagram-card")).toHaveCount(2)
      for (const card of await page.locator(".diagram-card").all()) {
        await card.getByRole("button", { name: "Fit to screen" }).click()
        await expect
          .poll(async () => {
            const viewport = await card.locator(".diagram-viewport").boundingBox()
            const diagram = await card.locator(".mermaid-diagram").boundingBox()
            return Boolean(
              viewport &&
                diagram &&
                diagram.width <= viewport.width + 1 &&
                diagram.height <= viewport.height + 1,
            )
          })
          .toBe(true)
      }
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      ).toBe(true)
    }

    if (width === 375) {
      const sizes = await page
        .locator(".diagram-card")
        .first()
        .locator(".diagram-controls button")
        .evaluateAll((buttons) =>
          buttons.map((button) => {
            const bounds = button.getBoundingClientRect()
            return { height: bounds.height, width: bounds.width }
          }),
        )
      expect(sizes.every((size) => size.height >= 44 && size.width >= 44)).toBe(true)
    }
  })
}

test.describe("touch fullscreen fallback", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

  test("keeps inline touch page-safe and supports fullscreen pan and pinch", async ({
    context,
    page,
  }) => {
    await page.goto(`#/s/${token}`)
    const card = page.locator(".diagram-card").first()
    await expect(card.getByRole("img", { name: "Mermaid diagram" })).toBeVisible()
    const viewport = card.getByRole("region", { name: /Interactive Mermaid diagram/ })
    const stage = card.locator(".mermaid-diagram")
    await card.getByRole("button", { name: "Reset zoom" }).click()

    const inlineTransform = await stage.getAttribute("style")
    await viewport.evaluate((element) => {
      element.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          clientX: 200,
          clientY: 200,
          pointerId: 1,
          pointerType: "touch",
        }),
      )
      element.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          clientX: 120,
          clientY: 220,
          pointerId: 1,
          pointerType: "touch",
        }),
      )
      element.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          pointerId: 1,
          pointerType: "touch",
        }),
      )
    })
    expect(await stage.getAttribute("style")).toBe(inlineTransform)

    const inlineBox = await viewport.boundingBox()
    if (!inlineBox) throw new Error("inline viewport missing")
    const initialScroll = await page.evaluate(() => window.scrollY)
    const cdp = await context.newCDPSession(page)
    const touchX = inlineBox.x + inlineBox.width / 2
    const touchY = inlineBox.y + Math.min(inlineBox.height - 20, 180)
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: touchX, y: touchY }],
    })
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: touchX, y: touchY - 120 }],
    })
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(initialScroll)
    expect(await stage.getAttribute("style")).toBe(inlineTransform)
    await card.scrollIntoViewIfNeeded()

    await card.evaluate((element) => {
      element.requestFullscreen = () => Promise.reject(new Error("denied for fallback test"))
    })
    const fullscreen = card.getByRole("button", { name: "Fullscreen" })
    await fullscreen.click()
    await expect(card).toHaveClass(/diagram-expanded/)
    await expect(page.locator(".app-header")).toHaveJSProperty("inert", true)

    const beforePan = await stage.getAttribute("style")
    await viewport.evaluate((element) => {
      const pointer = (type: string, id: number, x: number, y: number) =>
        element.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            clientX: x,
            clientY: y,
            pointerId: id,
            pointerType: "touch",
          }),
        )
      pointer("pointerdown", 1, 220, 300)
      pointer("pointermove", 1, 130, 340)
      pointer("pointerup", 1, 130, 340)
    })
    expect(await stage.getAttribute("style")).not.toBe(beforePan)

    const zoomBefore = await card.getByLabel("Current zoom").textContent()
    await viewport.evaluate((element) => {
      const pointer = (type: string, id: number, x: number, y: number) =>
        element.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            clientX: x,
            clientY: y,
            pointerId: id,
            pointerType: "touch",
          }),
        )
      pointer("pointerdown", 1, 150, 300)
      pointer("pointerdown", 2, 250, 300)
      pointer("pointermove", 2, 320, 320)
      pointer("pointerup", 1, 150, 300)
      pointer("pointerup", 2, 320, 320)
    })
    await expect(card.getByLabel("Current zoom")).not.toHaveText(zoomBefore ?? "")

    await viewport.press("Escape")
    await expect(card).not.toHaveClass(/diagram-expanded/)
    await expect(page.locator(".app-header")).toHaveJSProperty("inert", false)
    await expect(fullscreen).toBeFocused()
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    ).toBe(true)
    const sizes = await card.locator(".diagram-controls button").evaluateAll((buttons) =>
      buttons.map((button) => {
        const bounds = button.getBoundingClientRect()
        return { height: bounds.height, width: bounds.width }
      }),
    )
    expect(sizes.every((size) => size.height >= 44 && size.width >= 44)).toBe(true)
  })
})
