import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { ThemeControl, ThemeProvider, useAppearance, useDiagramTheme } from "./theme"

function mockDeviceAppearance(matches: boolean) {
  const media = Object.assign(new EventTarget(), { matches })
  vi.stubGlobal("matchMedia", () => media)
  return (dark: boolean) => {
    media.matches = dark
    act(() => {
      media.dispatchEvent(Object.assign(new Event("change"), { matches: dark }))
    })
  }
}

function AppearanceValue() {
  return (
    <>
      <ThemeControl />
      <output aria-label="Effective appearance">{useAppearance()}</output>
      <output aria-label="Diagram theme">{useDiagramTheme()}</output>
    </>
  )
}

function renderTheme() {
  return render(
    <ThemeProvider>
      <AppearanceValue />
    </ThemeProvider>,
  )
}

function expectAppearance(theme: string, appearance: string) {
  expect(screen.getByLabelText("Diagram theme")).toHaveTextContent(theme)
  expect(screen.getByLabelText("Effective appearance")).toHaveTextContent(appearance)
}

describe("ThemeProvider", () => {
  it.each([
    ["minimal", "minimal", "light", "blue", "slate"],
    ["drafting", "drafting", "light", "blue", "slate"],
    ["gallery", "gallery", "light", "bronze", "sand"],
    ["reading", "reading", "light", "jade", "sage"],
    ["light", "minimal", "light", "blue", "slate"],
    ["sepia", "gallery", "light", "bronze", "sand"],
    ["sage", "reading", "light", "jade", "sage"],
    ["dark", "minimal", "dark", "blue", "slate"],
    ["midnight", "drafting", "dark", "blue", "slate"],
  ])("maps %s to %s + %s without rewriting storage", (stored, theme, mode, accent, gray) => {
    const setDark = mockDeviceAppearance(mode === "light")
    localStorage.setItem("morsel-theme", stored)
    const { container } = renderTheme()
    const root = container.querySelector(`[data-diagram-theme="${theme}"]`)
    expect(root).toHaveAttribute("data-theme-mode", mode)
    expect(root).toHaveAttribute("data-appearance", mode)
    expect(root).toHaveAttribute("data-accent-color", accent)
    expect(root).toHaveAttribute("data-gray-color", gray)
    expectAppearance(theme, mode)
    setDark(mode === "dark")
    setDark(mode === "light")
    expectAppearance(theme, mode)
    expect(localStorage.getItem("morsel-theme")).toBe(stored)
  })

  it.each([
    null,
    "system",
    "invalid",
    "null",
    '{"theme":"studio","mode":"light"}',
    '{"theme":"gallery","mode":"bad"}',
  ])("uses Minimal + System for %s and follows the device without persisting it", (stored) => {
    const setDark = mockDeviceAppearance(true)
    if (stored !== null) localStorage.setItem("morsel-theme", stored)
    renderTheme()
    expect(screen.getByRole("radio", { name: "Minimal" })).toBeChecked()
    const system = screen.getByRole("radio", { name: "System" })
    expect(system).toBeChecked()
    expect(system).toHaveAccessibleDescription("Now: Dark")
    expectAppearance("minimal", "dark")
    setDark(false)
    expectAppearance("minimal", "light")
    expect(system).toHaveAccessibleDescription("Now: Light")
    expect(localStorage.getItem("morsel-theme")).toBe(stored)
  })

  it("retains the selected theme when switching between automatic and fixed modes", async () => {
    const setDark = mockDeviceAppearance(false)
    const user = userEvent.setup()
    renderTheme()
    await user.click(screen.getByRole("radio", { name: "Gallery" }))
    expectAppearance("gallery", "light")
    setDark(true)
    expectAppearance("gallery", "dark")
    await user.click(screen.getByRole("radio", { name: "Light" }))
    setDark(false)
    setDark(true)
    expectAppearance("gallery", "light")
    await user.click(screen.getByRole("radio", { name: "Reading" }))
    expectAppearance("reading", "light")
    expect(localStorage.getItem("morsel-theme")).toBe(
      JSON.stringify({ theme: "reading", mode: "light" }),
    )
    await user.click(screen.getByRole("radio", { name: "System" }))
    expectAppearance("reading", "dark")
    expect(localStorage.getItem("morsel-theme")).toBe(
      JSON.stringify({ theme: "reading", mode: "system" }),
    )
  })

  it("restores a saved pair and reacts to changes from other tabs", () => {
    mockDeviceAppearance(false)
    localStorage.setItem("morsel-theme", JSON.stringify({ theme: "gallery", mode: "dark" }))
    renderTheme()
    expectAppearance("gallery", "dark")
    localStorage.setItem("morsel-theme", JSON.stringify({ theme: "drafting", mode: "system" }))
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "morsel-theme" }))
    })
    expectAppearance("drafting", "light")
  })
})
