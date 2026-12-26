import { act, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import axe from "axe-core"
import { beforeEach, describe, expect, it, vi } from "vitest"
import * as renderer from "../markdown/mermaidRenderer"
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
  beforeEach(() => {
    vi.spyOn(renderer, "renderMermaid").mockResolvedValue("<svg><text>Workflow</text></svg>")
  })

  it("offers accessible reader settings and a local Markdown and Mermaid sample", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const { container } = renderSettings()
    expect(screen.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible()
    expect(screen.queryByRole("heading", { name: "Mermaid styles" })).not.toBeInTheDocument()
    const themes = screen.getByRole("group", { name: "Theme" })
    const modes = screen.getByRole("group", { name: "Mode" })
    expect(within(modes).getAllByRole("radio")).toHaveLength(3)
    expect(within(modes).getByRole("radio", { name: "System" })).toBeChecked()
    expect(within(themes).getAllByRole("radio")).toHaveLength(4)
    expect(within(themes).getByRole("radio", { name: "Minimal" })).toBeChecked()
    expect(themes).toHaveAccessibleDescription(/System follows your device/)
    const preview = within(screen.getByRole("region", { name: "Theme preview" }))
    expect(preview.getByRole("heading", { name: "Publish a note" })).toBeVisible()
    expect(preview.getByText("update.md", { selector: "code" })).toBeVisible()
    expect(preview.getByText("release notes", { selector: "strong" })).toBeVisible()
    const figure = preview.getByRole("figure")
    expect(within(figure).getByText("Classic")).toBeVisible()
    expect(preview.getByRole("link")).toHaveAttribute("href", `#${figure.id}`)
    expect(await within(figure).findByText("Workflow")).toBeVisible()
    expect(await axe.run(container).then((result) => result.violations)).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("updates the site, sample and storage together without applying a hovered theme", async () => {
    const { container } = renderSettings()
    const user = userEvent.setup()
    const reading = screen.getByRole("radio", { name: "Reading" })
    await user.hover(reading)
    expect(reading).not.toBeChecked()
    expect(localStorage.getItem("morsel-theme")).toBeNull()
    await user.click(reading)
    expect(reading).toBeChecked()
    expect(localStorage.getItem("morsel-theme")).toBe(
      JSON.stringify({ theme: "reading", mode: "system" }),
    )
    expect(container.querySelector('[data-diagram-theme="reading"]')).toBeInTheDocument()
    const preview = screen.getByRole("region", { name: "Theme preview" })
    expect(preview).toHaveTextContent("Reading · Light")
    expect(preview).toHaveTextContent("Classic")
    expect(renderer.renderMermaid).toHaveBeenLastCalledWith(expect.any(String), "light", "reading")
  })

  it("ignores late renders and keeps the example readable if Mermaid fails", async () => {
    let finish!: (svg: string) => void
    vi.mocked(renderer.renderMermaid)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      )
      .mockRejectedValueOnce(new Error("Render failed"))
    renderSettings()
    const user = userEvent.setup()
    await user.click(screen.getByRole("radio", { name: "Dark" }))
    const diagram = screen.getByRole("img", { name: "Draft, then review, then publish" })
    expect(diagram).toHaveTextContent("Draft → Review → Publish")
    await act(async () => finish("<svg><text>Old theme</text></svg>"))
    expect(diagram).toHaveTextContent("Draft → Review → Publish")
    await user.click(screen.getByRole("radio", { name: "Reading" }))
    expect(await screen.findByText("Workflow")).toBeVisible()
  })

  it("restores the saved theme after the settings page remounts", async () => {
    const first = renderSettings()
    const user = userEvent.setup()
    await user.click(screen.getByRole("radio", { name: "Drafting" }))
    await user.click(screen.getByRole("radio", { name: "Dark" }))
    first.unmount()
    const second = renderSettings()
    expect(screen.getByRole("radio", { name: "Drafting" })).toBeChecked()
    expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked()
    expect(second.container.querySelector('[data-appearance="dark"]')).toBeInTheDocument()
  })

  it("uses the default theme for an invalid saved value", () => {
    localStorage.setItem("morsel-theme", "invalid")
    renderSettings()
    expect(screen.getByRole("radio", { name: "Minimal" })).toBeChecked()
  })

  it("keeps the theme usable when browser storage is unavailable", async () => {
    for (const method of ["getItem", "setItem"] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new DOMException("Storage unavailable", "SecurityError")
      })
    }
    const { container } = renderSettings()
    expect(screen.getByRole("radio", { name: "Minimal" })).toBeChecked()
    const reading = screen.getByRole("radio", { name: "Reading" })
    await userEvent.setup().click(reading)
    expect(reading).toBeChecked()
    expect(container.querySelector('[data-diagram-theme="reading"]')).toBeInTheDocument()
  })
})
