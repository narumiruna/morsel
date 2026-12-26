import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import axe from "axe-core"
import { describe, expect, it, vi } from "vitest"
import { ThemeProvider } from "../theme"
import { SettingsPage } from "./SettingsPage"

function renderSettings() {
  return render(
    <ThemeProvider>
      <SettingsPage />
    </ThemeProvider>,
  )
}

describe("SettingsPage", () => {
  it("offers accessible reader settings without account or network access", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const { container } = renderSettings()
    expect(screen.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible()
    expect(screen.getByRole("heading", { name: "Themes", level: 2 })).toBeVisible()
    expect(screen.queryByRole("heading", { name: "Mermaid styles" })).not.toBeInTheDocument()
    const theme = screen.getByRole("combobox", { name: "Theme" })
    expect(theme).toHaveTextContent("Modern minimal")
    expect(theme).toHaveAccessibleDescription(/System follows your device/)
    expect(theme).toHaveAccessibleDescription(/Hand-drawn in Soft reading/)
    expect(screen.getAllByRole("combobox")).toEqual([theme])
    expect(await axe.run(container).then((result) => result.violations)).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("offers every theme and applies changes immediately", async () => {
    const { container } = renderSettings()
    const user = userEvent.setup()
    await user.click(screen.getByRole("combobox", { name: "Theme" }))
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Modern minimal",
      "Architectural drafting",
      "Modern gallery",
      "Soft reading",
      "System",
      "Light",
      "Sepia",
      "Sage",
      "Dark",
      "Midnight",
    ])
    await user.click(screen.getByRole("option", { name: "Architectural drafting" }))
    expect(localStorage.getItem("morsel-theme")).toBe("drafting")
    expect(container.querySelector('[data-theme-mode="drafting"]')).toBeInTheDocument()
  })

  it("restores the saved theme after the settings page remounts", async () => {
    const first = renderSettings()
    const user = userEvent.setup()
    await user.click(screen.getByRole("combobox", { name: "Theme" }))
    await user.click(screen.getByRole("option", { name: "Midnight" }))
    first.unmount()
    const second = renderSettings()
    expect(screen.getByRole("combobox", { name: "Theme" })).toHaveTextContent("Midnight")
    expect(second.container.querySelector('[data-appearance="dark"]')).toBeInTheDocument()
  })

  it("uses the default theme for an invalid saved value", () => {
    localStorage.setItem("morsel-theme", "invalid")
    renderSettings()
    expect(screen.getByRole("combobox", { name: "Theme" })).toHaveTextContent("Modern minimal")
  })

  it("keeps the theme usable when browser storage is unavailable", async () => {
    for (const method of ["getItem", "setItem"] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new DOMException("Storage unavailable", "SecurityError")
      })
    }
    const { container } = renderSettings()
    const user = userEvent.setup()
    const theme = screen.getByRole("combobox", { name: "Theme" })
    expect(theme).toHaveTextContent("Modern minimal")
    await user.click(theme)
    await user.click(screen.getByRole("option", { name: "Soft reading" }))
    expect(theme).toHaveTextContent("Soft reading")
    await waitFor(() =>
      expect(container.querySelector('[data-theme-mode="reading"]')).toBeInTheDocument(),
    )
  })
})
