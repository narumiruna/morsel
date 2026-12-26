import { describe, expect, it } from "vitest"
import { renderMermaid } from "./mermaidRenderer"

describe("Mermaid 13 themes", () => {
  it("scopes the helper CSS to Classic flowcharts and shares theme colors with sequences", async () => {
    const source = "graph TD; A-->B; class B ndv-emphasis"
    const gallery = await renderMermaid(source, "light", "gallery")
    const reading = await renderMermaid(source, "light", "reading")
    const holder = document.createElement("div")
    holder.innerHTML = gallery + reading
    const diagrams = holder.querySelectorAll("svg")
    expect(diagrams).toHaveLength(2)
    expect(diagrams[0]?.id).not.toBe(diagrams[1]?.id)
    for (const diagram of diagrams) {
      expect(diagram.querySelector("style")?.textContent).toContain(`#${diagram.id} {`)
    }
    expect(diagrams[0]?.querySelector(".node > rect")).not.toBeNull()
    expect(diagrams[1]?.querySelector(".node > rect")).not.toBeNull()
    expect(gallery).toContain("#994527")
    expect(reading).toContain("#d9ede0")

    const sequence = await renderMermaid("sequenceDiagram\nAlice->>Bob: Hi", "light", "gallery")
    expect(sequence).toContain("mermaid-sequence")
    expect(sequence).not.toContain("ndv-emphasis")
    expect(sequence).toContain("Georgia")
    expect(sequence).toContain("#855134")
    expect(await renderMermaid(source, "light")).toContain("#283442")
  })

  it("keeps sequence colors supplied by the author in dark mode", async () => {
    const source = `---
config:
  themeVariables:
    actorBkg: "#123456"
    signalColor: "#abcdef"
---
sequenceDiagram
Alice->>Bob: Hi`
    const svg = await renderMermaid(source, "dark", "reading")
    expect(svg).toContain("#123456")
    expect(svg).toContain("#abcdef")
    expect(svg).toContain("#deeee6")
  })

  it.each([
    ["gallery", "flowchart:\n    look: handDrawn", ".node path"],
    ["minimal", "handDrawn: true", ".node path"],
    ["reading", "handDrawn: false", ".node > rect"],
    ["reading", "look: classic", ".node > rect"],
    ["reading", "flowchart:\n    look: neo", ".node > rect"],
  ] as const)("keeps source colors and overrides %s with %s", async (theme, config, selector) => {
    const source = `---
config:
  themeVariables:
    primaryColor: "#ff8800"
  ${config}
---
flowchart LR
A-->B`
    const svg = await renderMermaid(source, "light", theme)
    expect(svg).toContain("#ff8800")
    const holder = document.createElement("div")
    holder.innerHTML = svg
    expect(holder.querySelector(selector)).not.toBeNull()
  })
})
