import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderMermaid, sanitizeMermaidSVG } from "./mermaidRenderer"

const mermaidMock = vi.hoisted(() => ({
  registerPlugins: vi.fn(),
  initialize: vi.fn(),
  detectType: () => "sequence",
  parse: vi.fn(),
  render: vi.fn(),
}))

vi.mock("mermaid", () => ({ default: mermaidMock }))

beforeEach(() => {
  mermaidMock.initialize.mockReset()
  mermaidMock.render.mockReset()
})

describe("Mermaid renderer", () => {
  it("serializes jobs and resets the theme defaults between diagrams", async () => {
    let finishFirst: ((value: { svg: string }) => void) | undefined
    mermaidMock.render
      .mockImplementationOnce(
        () =>
          new Promise<{ svg: string }>((resolve) => {
            finishFirst = resolve
          }),
      )
      .mockResolvedValueOnce({ svg: "<svg><text>second</text></svg>" })

    const first = renderMermaid("sequenceDiagram\nA->>B: Hello", "light", "reading")
    const second = renderMermaid("sequenceDiagram\nC->>D: Hi", "dark")
    await vi.waitFor(() => expect(mermaidMock.render).toHaveBeenCalledTimes(1))
    finishFirst?.({ svg: "<svg><text>first</text></svg>" })
    await expect(first).resolves.toContain("first")
    await expect(second).resolves.toContain("second")

    expect(mermaidMock.initialize.mock.calls[0]?.[0]).toMatchObject({
      imageLabels: false,
      securityLevel: "strict",
      theme: "default",
      handDrawn: false,
    })
    expect(mermaidMock.initialize.mock.calls[0]?.[0]).not.toHaveProperty("secure")
    expect(mermaidMock.initialize.mock.calls[1]?.[0]).toMatchObject({
      theme: "dark",
      handDrawn: false,
    })
  })

  it("honors legacy Classic in Reading outside flowcharts", async () => {
    const source = "---\nconfig:\n  look: classic\n---\nsequenceDiagram\nAlice->>Bob: Hi"
    mermaidMock.render.mockResolvedValueOnce({ svg: "<svg><text>safe</text></svg>" })
    mermaidMock.parse.mockResolvedValueOnce({
      diagramType: "sequence",
      config: { look: "classic" },
    })
    await renderMermaid(source, "light", "reading")
    expect(mermaidMock.render).toHaveBeenCalledWith(expect.any(String), source, {
      config: expect.objectContaining({ handDrawn: false, secure: ["handDrawn"] }),
    })
  })

  it("continues the queue after a rejected render", async () => {
    mermaidMock.render
      .mockRejectedValueOnce(new Error("bad diagram"))
      .mockResolvedValueOnce({ svg: "<svg><text>safe</text></svg>" })
    await expect(renderMermaid("bad", "light")).rejects.toThrow("bad diagram")
    await expect(renderMermaid("graph TD; A-->B", "light")).resolves.toContain("safe")
  })

  it("removes active content, foreign objects, and external links", () => {
    const sanitized = sanitizeMermaidSVG(
      '<svg onload="alert(1)"><style>.bad{fill:url(https://evil.invalid/pixel)}</style><script>alert(1)</script><foreignObject>bad</foreignObject><a href="https://evil.invalid"><text style="fill:url(https://evil.invalid/pixel)">safe</text></a><path marker-end="url(#arrow)" /></svg>',
    )
    expect(sanitized).toContain("safe")
    expect(sanitized).toContain("url(#arrow)")
    expect(sanitized).not.toMatch(/onload|script|foreignObject|https:\/\/evil/i)
  })

  it("rejects CSS escapes that conceal external references", () => {
    const sanitized = sanitizeMermaidSVG(
      String.raw`<svg><style>.bad{fill:u\72l(https://attacker.invalid/style)}</style><text style="fill:u\72l(https://attacker.invalid/attribute)">safe</text><path marker-end="url(#arrow)" /></svg>`,
    )
    expect(sanitized).toContain("safe")
    expect(sanitized).toContain("url(#arrow)")
    expect(sanitized).not.toMatch(/attacker|\\72/i)
  })
})
