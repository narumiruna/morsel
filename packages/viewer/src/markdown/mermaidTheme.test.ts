import { describe, expect, it } from "vitest"
import { renderMermaid } from "./mermaidRenderer"

describe("Mermaid 13 themes", () => {
  it("scopes the helper CSS to each flowchart and leaves unrelated diagrams alone", async () => {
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
    expect(diagrams[1]?.querySelector(".node path")).not.toBeNull()
    expect(gallery).toContain("#994527")
    expect(reading).toContain("#d9ede0")

    const sequence = await renderMermaid("sequenceDiagram\nAlice->>Bob: Hi", "light", "gallery")
    expect(sequence).toContain("mermaid-sequence")
    expect(sequence).not.toMatch(/ndv-emphasis|Georgia/)
    expect(await renderMermaid(source, "light")).not.toContain("<style>")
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
