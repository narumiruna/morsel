import { expect, type Page } from "@playwright/test"
import axe from "axe-core"

export const palettes = [
  ["Minimal", "Light", "rgb(255, 255, 255)", "rgb(40, 85, 217)", /Inter/],
  ["Minimal", "Dark", "rgb(22, 27, 34)", "rgb(152, 188, 255)", /Inter/],
  ["Drafting", "Light", "rgb(252, 253, 255)", "rgb(7, 95, 186)", /monospace/],
  ["Drafting", "Dark", "rgb(16, 30, 47)", "rgb(134, 198, 255)", /monospace/],
  ["Gallery", "Light", "rgb(252, 250, 245)", "rgb(148, 61, 32)", /Georgia/],
  ["Gallery", "Dark", "rgb(33, 27, 24)", "rgb(242, 173, 133)", /Georgia/],
  ["Reading", "Light", "rgb(246, 249, 244)", "rgb(39, 100, 72)", /^Arial/],
  ["Reading", "Dark", "rgb(20, 36, 30)", "rgb(152, 220, 178)", /^Arial/],
] as const

export const appearances = palettes.map(([theme, mode]) => `${theme}-${mode}` as const)

export async function useAppearance(page: Page, appearance: (typeof appearances)[number]) {
  const [theme, mode] = appearance.toLowerCase().split("-")
  // A fixed mode must override the device preference.
  await page.emulateMedia({ colorScheme: mode === "light" ? "dark" : "light" })
  await page.addInitScript((value) => {
    if (window === window.top) localStorage.setItem("morsel-theme", value)
  }, JSON.stringify({ theme, mode }))
}

export async function expectAppearance(page: Page, theme: string, mode: string, resolved = mode) {
  const root = page.locator(".morsel-theme")
  await expect(root).toHaveAttribute("data-diagram-theme", theme)
  await expect(root).toHaveAttribute("data-theme-mode", mode)
  await expect(root).toHaveAttribute("data-appearance", resolved)
}

export async function checkControlContrast(page: Page) {
  const measurements = await page.evaluate(() => {
    type Color = [number, number, number, number]
    const color = (value: string): Color => {
      const values = value.match(/[\d.]+/g)?.map(Number) ?? []
      const scale = value.startsWith("color(srgb") ? 255 : 1
      return [
        (values[0] ?? 0) * scale,
        (values[1] ?? 0) * scale,
        (values[2] ?? 0) * scale,
        values[3] ?? 1,
      ]
    }
    const blend = (front: Color, back: Color): Color => [
      front[0] * front[3] + back[0] * (1 - front[3]),
      front[1] * front[3] + back[1] * (1 - front[3]),
      front[2] * front[3] + back[2] * (1 - front[3]),
      1,
    ]
    const background = (element: Element | null): Color => {
      const layers: Color[] = []
      for (let node = element; node; node = node.parentElement)
        layers.unshift(color(getComputedStyle(node).backgroundColor))
      return layers.reduce((back, front) => blend(front, back), [255, 255, 255, 1] as Color)
    }
    const luminance = (rgb: Color) => {
      const channels = rgb.slice(0, 3).map((value) => {
        const channel = value / 255
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
      })
      return (channels[0] ?? 0) * 0.2126 + (channels[1] ?? 0) * 0.7152 + (channels[2] ?? 0) * 0.0722
    }
    const contrast = (left: Color, right: Color) => {
      const a = luminance(left),
        b = luminance(right)
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    }
    const controls = [
      ...document.querySelectorAll<HTMLElement>(
        "input:not(:disabled), select:not(:disabled), .share-copy-link:enabled",
      ),
    ]
      .filter((element) => element.getBoundingClientRect().width > 0)
      .map((element) => {
        const style = getComputedStyle(element)
        const inside = background(element),
          outside = background(element.parentElement)
        return {
          id: element.id || element.textContent,
          contrast: Math.min(
            contrast(blend(color(style.borderTopColor), inside), inside),
            contrast(blend(color(style.borderTopColor), outside), outside),
          ),
        }
      })
    const labels = [
      ...document.querySelectorAll(
        ".share-search button:enabled, .share-copy-link:enabled, .auth-page button:enabled",
      ),
    ].map((element) => {
      const paper = background(element)
      const ink = blend(color(getComputedStyle(element).color), paper)
      return { text: element.textContent, contrast: contrast(ink, paper) }
    })
    const active = document.activeElement
    const style = active ? getComputedStyle(active) : null
    const outside = background(active?.parentElement ?? null)
    return {
      controls,
      labels,
      outline: style
        ? {
            width: Number.parseFloat(style.outlineWidth),
            contrast: contrast(blend(color(style.outlineColor), outside), outside),
          }
        : null,
    }
  })
  for (const label of measurements.labels)
    expect(label.contrast, `Button label ${label.text}`).toBeGreaterThanOrEqual(4.5)
  for (const control of measurements.controls)
    expect(control.contrast, `Control boundary ${control.id}`).toBeGreaterThanOrEqual(3)
  expect(measurements.outline?.width).toBeGreaterThanOrEqual(2)
  expect(measurements.outline?.contrast).toBeGreaterThanOrEqual(3)
}

export async function checkAxe(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  )
  // Inspect the final colors, not a partially transparent dialog/menu transition.
  await page.evaluate(async () => {
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => {})),
    )
  })
  await page.evaluate(axe.source)
  const violations = await page.evaluate(async () => {
    const browserAxe = (window as unknown as { axe: typeof axe }).axe
    const result = await browserAxe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] },
    })
    return result.violations.map((violation) => ({
      id: violation.id,
      nodes: violation.nodes.map((node) => node.target),
    }))
  })
  expect(violations).toEqual([])
}
