import { describe, expect, it } from "vitest"
import { renderMermaid } from "./mermaidRenderer"

describe("Mermaid 13 themes", () => {
  it("scopes the helper CSS to each flowchart and leaves unrelated diagrams alone", async () => {
    const source = "graph TD; A-->B; class B ndv-emphasis"
    const gallery = await renderMermaid(source, "light", undefined, "gallery")
    const reading = await renderMermaid(source, "light", undefined, "reading")
    const holder = document.createElement("div")
    holder.innerHTML = gallery + reading
    const diagrams = holder.querySelectorAll("svg")
    expect(diagrams).toHaveLength(2)
    expect(diagrams[0]?.id).not.toBe(diagrams[1]?.id)
    for (const diagram of diagrams) {
      expect(diagram.querySelector("style")?.textContent).toContain(`#${diagram.id} {`)
    }
    expect(gallery).toContain("#994527")
    expect(reading).toContain("#d9ede0")

    const sequence = await renderMermaid(
      "sequenceDiagram\nAlice->>Bob: Hi",
      "light",
      undefined,
      "gallery",
    )
    expect(sequence).toContain("mermaid-sequence")
    expect(sequence).not.toMatch(/ndv-emphasis|Georgia/)
    expect(await renderMermaid(source, "light")).not.toContain("<style>")
  })

  it("keeps source colors and look unless the reader explicitly overrides the look", async () => {
    const source = `---
config:
  themeVariables:
    primaryColor: "#ff8800"
  flowchart:
    look: handDrawn
---
flowchart LR
A-->B`
    const authored = await renderMermaid(source, "light", undefined, "gallery")
    const classic = await renderMermaid(source, "light", "classic", "gallery")
    for (const svg of [authored, classic]) {
      expect(svg).toContain("#ff8800")
      expect(svg).toContain("Georgia")
    }
    const holder = document.createElement("div")
    holder.innerHTML = authored
    expect(holder.querySelector(".node path")).not.toBeNull()
    holder.innerHTML = classic
    expect(holder.querySelector(".node > rect")).not.toBeNull()
  })
})
