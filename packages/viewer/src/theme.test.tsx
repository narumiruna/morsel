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

describe("ThemeProvider appearance context", () => {
  it.each([
    ["minimal", "light", "blue", "slate"],
    ["drafting", "light", "blue", "slate"],
    ["gallery", "light", "bronze", "sand"],
    ["reading", "light", "jade", "sage"],
    ["light", "light", "orange", "sand"],
    ["sepia", "light", "amber", "sand"],
    ["sage", "light", "jade", "sage"],
    ["dark", "dark", "orange", "sand"],
    ["midnight", "dark", "cyan", "slate"],
  ] as const)(
    "restores the %s theme with %s appearance",
    (mode, appearance, accentColor, grayColor) => {
      const setDark = mockDeviceAppearance(appearance === "light")
      localStorage.setItem("morsel-theme", mode)
      const { container } = render(
        <ThemeProvider>
          <AppearanceValue />
        </ThemeProvider>,
      )

      expect(screen.getByLabelText("Effective appearance")).toHaveTextContent(appearance)
      const theme = container.querySelector(`[data-theme-mode="${mode}"]`)
      expect(theme).toHaveAttribute("data-appearance", appearance)
      expect(theme).toHaveAttribute("data-accent-color", accentColor)
      expect(theme).toHaveAttribute("data-gray-color", grayColor)
      setDark(appearance === "dark")
      setDark(appearance === "light")
      expect(screen.getByLabelText("Effective appearance")).toHaveTextContent(appearance)
      expect(screen.getByLabelText("Diagram theme")).toHaveTextContent(mode)
      expect(localStorage.getItem("morsel-theme")).toBe(mode)
    },
  )

  it.each([null, "invalid"])("uses Modern minimal for %s on a dark device", (stored) => {
    const setDark = mockDeviceAppearance(true)
    if (stored !== null) localStorage.setItem("morsel-theme", stored)
    render(
      <ThemeProvider>
        <AppearanceValue />
      </ThemeProvider>,
    )

    expect(screen.getByRole("combobox", { name: "Theme" })).toHaveTextContent("Modern minimal")
    expect(screen.getByLabelText("Effective appearance")).toHaveTextContent("light")
    expect(screen.getByLabelText("Diagram theme")).toHaveTextContent("minimal")
    setDark(false)
    setDark(true)
    expect(screen.getByLabelText("Effective appearance")).toHaveTextContent("light")
    expect(localStorage.getItem("morsel-theme")).toBe(stored)
  })

  it("updates the diagram theme even when the appearance stays light", async () => {
    render(
      <ThemeProvider>
        <AppearanceValue />
      </ThemeProvider>,
    )
    const user = userEvent.setup()
    const theme = screen.getByRole("combobox", { name: "Theme" })
    await user.click(theme)
    await user.click(screen.getByRole("option", { name: "Modern gallery" }))
    expect(screen.getByLabelText("Diagram theme")).toHaveTextContent("gallery")
    expect(screen.getByLabelText("Effective appearance")).toHaveTextContent("light")
    expect(localStorage.getItem("morsel-theme")).toBe("gallery")

    await user.click(theme)
    await user.click(screen.getByRole("option", { name: "Light" }))
    expect(screen.getByLabelText("Diagram theme")).toHaveTextContent("light")
    expect(screen.getByLabelText("Effective appearance")).toHaveTextContent("light")
  })

  it("resolves System to the current device palette for the diagram frame", () => {
    const setDark = mockDeviceAppearance(true)
    localStorage.setItem("morsel-theme", "system")
    render(
      <ThemeProvider>
        <AppearanceValue />
      </ThemeProvider>,
    )

    expect(screen.getByLabelText("Effective appearance")).toHaveTextContent("dark")
    expect(screen.getByLabelText("Diagram theme")).toHaveTextContent("dark")
    setDark(false)
    expect(screen.getByLabelText("Effective appearance")).toHaveTextContent("light")
    expect(screen.getByLabelText("Diagram theme")).toHaveTextContent("light")
    expect(localStorage.getItem("morsel-theme")).toBe("system")
  })
})
