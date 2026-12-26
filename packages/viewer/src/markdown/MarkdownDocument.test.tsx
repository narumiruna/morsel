import { Theme } from "@radix-ui/themes"
import { act, fireEvent, render as renderComponent, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SettingsPage } from "../pages/SettingsPage"
import { ThemeProvider as BaseThemeProvider, ThemeControl } from "../theme"
import { MarkdownDocument } from "./MarkdownDocument"
import { MermaidDiagram } from "./MermaidDiagram"
import { MermaidLookProvider as BaseMermaidLookProvider } from "./mermaidLook"
import { VegaLiteChart } from "./VegaLiteChart"

const mermaidMock = vi.hoisted(() => ({
  configuration: undefined as unknown,
  render: vi.fn(),
}))
vi.mock("mermaid", () => ({
  default: {
    registerPlugins: vi.fn(),
    initialize: (configuration: unknown) => {
      mermaidMock.configuration = configuration
    },
    detectType: () => "flowchart-v2",
    render: mermaidMock.render,
  },
}))
const vegaEmbedMock = vi.hoisted(() => vi.fn())
vi.mock("vega-embed", () => ({ default: vegaEmbedMock }))

function mockDownload() {
  const blobs: Blob[] = []
  vi.spyOn(URL, "createObjectURL").mockImplementation((source) => {
    if (source instanceof Blob) blobs.push(source)
    return "blob:test"
  })
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
  return { blobs, click }
}

function mockCanvas() {
  // biome-ignore lint/complexity/useArrowFunction: The PNG exporter calls Image with new.
  vi.spyOn(globalThis, "Image").mockImplementation(function () {
    const image = document.createElement("img")
    queueMicrotask(() => image.dispatchEvent(new Event("load")))
    return image
  })
  const context = { fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn() }
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  )
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback, type) => {
    callback(new Blob(["png"], { type }))
  })
  return context
}

function ThemeProvider({ children }: { children: ReactNode }) {
  return (
    <BaseThemeProvider>
      <ThemeControl />
      {children}
    </BaseThemeProvider>
  )
}

function MermaidLookProvider({ children }: { children: ReactNode }) {
  return (
    <BaseMermaidLookProvider>
      <SettingsPage />
      {children}
    </BaseMermaidLookProvider>
  )
}

function render(ui: ReactNode) {
  return renderComponent(ui, { wrapper: Theme })
}

const renderDiagram = mermaidMock.render
const finalizeChart = vi.fn()

beforeEach(() => {
  renderDiagram.mockReset()
  renderDiagram.mockResolvedValue({
    svg: '<svg viewBox="0 0 10 10"><title>Safe diagram</title><path d="M0 0" /></svg>',
  })
  finalizeChart.mockReset()
  vegaEmbedMock.mockReset()
  vegaEmbedMock.mockImplementation(async (element: HTMLElement, spec: { description?: string }) => {
    element.setAttribute("role", "graphics-document")
    element.setAttribute("aria-label", spec.description ?? "Vega visualization")
    element.innerHTML = '<svg viewBox="0 0 10 10"><text>Vega chart</text></svg>'
    return { finalize: finalizeChart }
  })
})

describe("MarkdownDocument", () => {
  it("renders Markdown and GFM without authored HTML", () => {
    const { container } = render(
      <MarkdownDocument
        content={`# Heading

~~strike~~ and \`inline\`.

- [x] done

| A | B |
| - | - |
| 1 | 2 |

> quote

\`\`\`js
alert("escaped")
\`\`\`

<script data-evil="yes">window.pwned = true</script>`}
      />,
    )
    expect(screen.getByRole("heading", { name: "Heading" })).toBeInTheDocument()
    expect(container.querySelector("del")).toHaveTextContent("strike")
    expect(container.querySelector("table")).toBeInTheDocument()
    expect(container.querySelector('input[type="checkbox"]')).toBeDisabled()
    expect(container.querySelector("blockquote")).toHaveTextContent("quote")
    expect(container.querySelector("script")).not.toBeInTheDocument()
    expect(container.innerHTML).not.toContain("data-evil")
  })

  it("highlights fenced code without changing its source", () => {
    const { container } = render(
      <MarkdownDocument
        content={'```go\npackage main\n\nfunc main() {\n  println("hello")\n}\n```'}
      />,
    )
    const code = container.querySelector("pre code")
    expect(code).toHaveClass("hljs", "language-go")
    expect(code).toHaveTextContent('package main func main() { println("hello") }')
    expect(code?.querySelector(".hljs-keyword")).toHaveTextContent("package")
  })

  it("renders inline and display math with KaTeX trust disabled", () => {
    const { container } = render(
      <MarkdownDocument
        content={"Inline $x^2$\n\n$$\\frac{1}{2}$$\n\n$\\href{javascript:alert(1)}{bad}$"}
      />,
    )
    expect(container.querySelectorAll(".katex").length).toBeGreaterThan(1)
    expect(container.querySelector(".katex-html .mord")).toBeInTheDocument()
    expect(container.querySelector('.katex a[href*="javascript"]')).not.toBeInTheDocument()
    expect(container.querySelector("script")).not.toBeInTheDocument()
  })

  it.each([String.raw`\sqrt{x}`, String.raw`\widehat{abc}`, String.raw`\overbrace{a+b}`])(
    "preserves SVG geometry in the formula %s",
    (formula) => {
      const { container } = render(<MarkdownDocument content={`$${formula}$`} />)
      const svg = container.querySelector(".katex-html svg")
      expect(svg).toHaveAttribute("viewBox")
      expect(svg?.querySelector("path")).toHaveAttribute("d", expect.stringMatching(/\S/))
    },
  )

  it("keeps footnote references and return links aligned with protected IDs", () => {
    const { container } = render(
      <MarkdownDocument
        content={
          "A note[^note] and its repeat[^note]. Another[^__proto__].\n\n[^note]: Footnote text.\n\n[^__proto__]: Protected ID.\n\n[Ordinary anchor](#document-title)"
        }
      />,
    )
    const links = container.querySelectorAll<HTMLAnchorElement>(
      "a[data-footnote-ref], a[data-footnote-backref]",
    )
    expect(links).toHaveLength(6)
    for (const link of links) {
      const id = decodeURIComponent(link.hash.slice(1))
      expect(id).toMatch(/^user-content-/)
      expect(document.getElementById(id)).toBeInTheDocument()
      const description = link.getAttribute("aria-describedby")
      if (description) expect(document.getElementById(description)).toHaveTextContent("Footnotes")
    }
    expect(screen.getByRole("link", { name: "Ordinary anchor" })).toHaveAttribute(
      "href",
      "#document-title",
    )
  })

  it("blocks untrusted HTML and TeX resource and style commands", () => {
    const { container } = render(
      <MarkdownDocument
        content={String.raw`$\href{https://evil.example}{link}$

$\includegraphics{https://evil.example/image.png}$

$\htmlStyle{background:url(https://evil.example/image.png)}{styled}$

<svg onload="alert(1)"><path d="M0 0" /></svg>

<span style="background:url(https://evil.example/image.png)">authored</span>`}
      />,
    )
    expect(container.querySelector("a, img, svg, script")).toBeNull()
    expect(container.querySelector('[onload], [style*="background"], [style*="url("]')).toBeNull()
  })

  it("allows safe URLs and strips dangerous URLs and attributes", () => {
    const { container } = render(
      <MarkdownDocument
        content={`[safe](https://example.com) [mail](mailto:test@example.com) [bad](javascript:alert(1))

![safe](https://images.example/a.png) ![inline](data:image/png;base64,iVBORw0KGgo=)

![bad](javascript:alert(1)) ![vector](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)

<img src=x onerror="window.pwned=true"><svg onload="window.pwned=true"></svg>`}
      />,
    )
    const safe = screen.getByRole("link", { name: "safe" })
    expect(safe).toHaveAttribute("target", "_blank")
    expect(safe).toHaveAttribute("rel", "noopener noreferrer")
    expect(screen.getByText("bad").closest("a")).not.toHaveAttribute("href")
    const image = screen.getByAltText("safe")
    expect(image).toHaveAttribute("referrerpolicy", "no-referrer")
    expect(image).toHaveAttribute("loading", "lazy")
    expect(screen.getByAltText("inline")).toHaveAttribute(
      "src",
      "data:image/png;base64,iVBORw0KGgo=",
    )
    expect(screen.getByAltText("vector")).not.toHaveAttribute("src")
    expect(container.innerHTML).not.toMatch(/onerror|onload|<svg/i)
  })

  it("does not load images when administrative inspection disables them", () => {
    const { container } = render(
      <MarkdownDocument
        content={`![capability](/v1/shares/${"A".repeat(43)})\n\n![](https://images.example/image.png)`}
        loadImages={false}
      />,
    )
    expect(container.querySelector("img")).toBeNull()
    expect(screen.getByText("Image not loaded: capability")).toBeInTheDocument()
    expect(screen.getByText("Image not loaded", { exact: true })).toBeInTheDocument()
  })

  it("keeps Mermaid source inert when images are disabled", () => {
    const source = `flowchart TD\nA@{ img: "/v1/shares/${"A".repeat(43)}", label: "test", h: 60 }`
    const { container } = render(
      <MarkdownDocument content={`\`\`\`mermaid\n${source}\n\`\`\``} loadImages={false} />,
    )
    expect(container.querySelector("pre > code.language-mermaid")).toHaveTextContent(
      source.replace("\n", " "),
    )
    expect(container.querySelector("img, svg")).toBeNull()
    expect(container.querySelector("pre")).toHaveAttribute("tabindex", "0")
    expect(renderDiagram).not.toHaveBeenCalled()
  })

  it("renders Vega-Lite blocks locally with locked embed options", async () => {
    const source = JSON.stringify({
      usermeta: { embedOptions: { actions: true, loader: { baseURL: "https://evil.example" } } },
      data: { values: [{ week: "W1", requests: 120 }] },
      description: "Weekly request volume",
      mark: "bar",
      encoding: {
        x: { field: "week", type: "nominal" },
        y: { field: "requests", type: "quantitative" },
      },
    })
    const { container } = render(
      <MarkdownDocument content={`Before\n\n\`\`\`vega-lite\n${source}\n\`\`\`\n\nAfter`} />,
    )

    expect(await screen.findByText("Vega chart")).toBeVisible()
    expect(screen.getByRole("graphics-document", { name: "Weekly request volume" })).toBeVisible()
    expect(container.querySelector("pre code.language-vega-lite")).not.toBeInTheDocument()
    expect(screen.getByText("Before")).toBeInTheDocument()
    expect(screen.getByText("After")).toBeInTheDocument()

    const [element, spec, options] = vegaEmbedMock.mock.calls[0] as [
      HTMLElement,
      Record<string, unknown>,
      {
        actions: boolean
        ast: boolean
        loader: {
          load: (uri: string) => Promise<string>
          sanitize: (uri: string) => Promise<{ href: string }>
        }
        mode: string
        renderer: string
        tooltip: boolean
      },
    ]
    expect(element).toHaveClass("vega-lite-render")
    expect(spec).not.toHaveProperty("usermeta")
    expect(options).toMatchObject({
      actions: false,
      ast: true,
      mode: "vega-lite",
      renderer: "svg",
      tooltip: false,
    })
    await expect(options.loader.load("https://evil.example/data.csv")).rejects.toThrow(
      "External resources are disabled",
    )
    await expect(options.loader.sanitize("https://evil.example/image.png")).rejects.toThrow(
      "External resources are disabled",
    )
  })

  it("gives Vega-Lite charts the shared viewer controls and exports", async () => {
    const source = JSON.stringify({
      data: { values: [{ category: "A", value: 1 }] },
      description: "Controlled chart",
      mark: "bar",
      encoding: {
        x: { field: "category", type: "nominal" },
        y: { field: "value", type: "quantitative" },
      },
    })
    render(<MarkdownDocument content={`\`\`\`vega-lite\n${source}\n\`\`\``} />)

    const graphic = await screen.findByRole("graphics-document", { name: "Controlled chart" })
    const stage = graphic.parentElement
    expect(stage).toHaveClass("vega-lite-chart")
    expect(stage).not.toHaveAttribute("role")
    expect(stage).not.toHaveAttribute("aria-label")
    expect(graphic.closest('[role="img"]')).toBeNull()
    const viewport = screen.getByRole("region", { name: "Interactive Vega-Lite chart" })
    expect(stage?.parentElement).toBe(viewport)
    expect(viewport).toHaveAccessibleDescription(
      "Use arrow keys to pan, plus or minus to zoom, and zero to fit.",
    )
    expect(graphic.closest(".diagram-card")).toHaveClass(
      "ndv-root",
      "diagram-card",
      "vega-lite-card",
    )
    expect(screen.getByRole("button", { name: "Fit to screen" })).toBeVisible()
    expect(screen.getByRole("button", { name: "Fullscreen" })).toBeVisible()
    expect(screen.getByRole("button", { name: "Show source" })).toBeVisible()
    await waitFor(() => expect(screen.getByRole("button", { name: "Zoom in" })).toBeEnabled())

    vi.spyOn(viewport, "clientWidth", "get").mockReturnValue(640)
    vi.spyOn(viewport, "clientHeight", "get").mockReturnValue(160)
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }))
    expect(screen.getByLabelText("Current zoom")).toHaveTextContent("125%")
    fireEvent.click(screen.getByRole("button", { name: "Show source" }))
    expect(screen.getByText(source)).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Show chart" }))
    expect(screen.getByRole("graphics-document", { name: "Controlled chart" })).toBe(graphic)
    expect(finalizeChart).not.toHaveBeenCalled()

    const download = mockDownload()
    fireEvent.click(screen.getByRole("button", { name: "Download SVG" }))
    expect(download.click.mock.contexts[0]).toHaveProperty("download", "vega-lite-chart.svg")
    expect(download.blobs[0]?.type).toMatch(/^image\/svg\+xml(?:;|$)/)
  })

  it("preserves chart retry and source labels", async () => {
    vegaEmbedMock.mockRejectedValueOnce(new Error("chart failed"))
    const source = '{"mark":"bar"}'
    render(<MarkdownDocument content={`\`\`\`vega-lite\n${source}\n\`\`\``} />)
    await screen.findByText("This Vega-Lite chart could not be rendered.")
    expect(screen.getByText("Show chart source")).toBeInTheDocument()
    expect(screen.getByText(source)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Retry chart" }))
    expect(await screen.findByText("Vega chart")).toBeVisible()
    expect(vegaEmbedMock).toHaveBeenCalledTimes(2)
  })

  it("rerenders Vega-Lite charts for the dark theme and finalizes old views", async () => {
    localStorage.setItem("morsel-theme", "light")
    render(
      <ThemeProvider>
        <MarkdownDocument content={'```vega-lite\n{"mark":"bar"}\n```'} />
      </ThemeProvider>,
    )
    await waitFor(() => expect(vegaEmbedMock).toHaveBeenCalledOnce())
    expect(vegaEmbedMock.mock.calls[0]?.[2]).toMatchObject({ theme: undefined })

    const user = userEvent.setup()
    await user.click(screen.getByRole("combobox", { name: "Theme" }))
    await user.click(screen.getByRole("option", { name: "Dark" }))
    await waitFor(() => expect(vegaEmbedMock).toHaveBeenCalledTimes(2))
    expect(finalizeChart).toHaveBeenCalledOnce()
    expect(vegaEmbedMock.mock.calls[1]?.[2]).toMatchObject({ theme: "dark" })
  })

  it("preserves the live chart and its export theme until a new appearance renders", async () => {
    localStorage.setItem("morsel-theme", "drafting")
    const source = '{"mark":{"type":"bar","color":"#1749a7"}}'
    const { unmount } = render(
      <ThemeProvider>
        <VegaLiteChart source={source} index={0} />
      </ThemeProvider>,
    )
    const chart = await screen.findByText("Vega chart")
    const card = chart.closest(".diagram-card")
    expect(card).toHaveAttribute("data-ndv-theme", "drafting")
    const user = userEvent.setup()
    await user.click(screen.getByRole("combobox", { name: "Theme" }))
    await user.click(screen.getByRole("option", { name: "Modern gallery" }))
    expect(card).toHaveAttribute("data-ndv-theme", "gallery")
    expect(vegaEmbedMock).toHaveBeenCalledOnce()
    expect(vegaEmbedMock.mock.calls[0]?.[1]).toEqual(JSON.parse(source))

    vegaEmbedMock.mockRejectedValueOnce(new Error("theme failed"))
    await user.click(screen.getByRole("combobox", { name: "Theme" }))
    await user.click(screen.getByRole("option", { name: "Dark" }))
    expect(await screen.findByText("This Vega-Lite chart could not be rendered.")).toBeVisible()
    expect(chart).toBeVisible()
    expect(card).toHaveAttribute("data-ndv-theme", "gallery")
    expect(finalizeChart).not.toHaveBeenCalled()
    const download = mockDownload()
    const context = mockCanvas()
    await user.click(screen.getByRole("button", { name: "Download PNG" }))
    await waitFor(() => expect(download.click).toHaveBeenCalledOnce())
    expect(context.fillStyle).toBe("#fcfaf5")

    await user.click(screen.getByRole("button", { name: "Retry chart" }))
    await waitFor(() => expect(finalizeChart).toHaveBeenCalledOnce())
    expect(chart).not.toBeInTheDocument()
    expect(screen.getByText("Vega chart")).toBeVisible()
    expect(card).toHaveClass("diagram-legacy", "diagram-dark")
    expect(vegaEmbedMock.mock.calls[2]?.[2]).toMatchObject({ theme: "dark" })
    await user.click(screen.getByRole("button", { name: "Download PNG" }))
    await waitFor(() => expect(download.click).toHaveBeenCalledTimes(2))
    expect(context.fillStyle).toBe("#111113")
    unmount()
    expect(finalizeChart).toHaveBeenCalledTimes(2)
  })

  it("removes a superseded Vega-Lite render that finishes after a theme change", async () => {
    const finalizeLight = vi.fn()
    const finalizeDark = vi.fn()
    let finishLight: (() => void) | undefined
    vegaEmbedMock
      .mockImplementationOnce(
        (element: HTMLElement) =>
          new Promise<{ finalize: () => void }>((resolve) => {
            finishLight = () => {
              element.innerHTML = "<svg><text>Stale light chart</text></svg>"
              resolve({ finalize: finalizeLight })
            }
          }),
      )
      .mockImplementationOnce(async (element: HTMLElement) => {
        element.innerHTML = "<svg><text>Current dark chart</text></svg>"
        return { finalize: finalizeDark }
      })
    localStorage.setItem("morsel-theme", "light")
    const { container } = render(
      <ThemeProvider>
        <MarkdownDocument content={'```vega-lite\n{"mark":"bar"}\n```'} />
      </ThemeProvider>,
    )
    await waitFor(() => expect(vegaEmbedMock).toHaveBeenCalledOnce())

    const user = userEvent.setup()
    await user.click(screen.getByRole("combobox", { name: "Theme" }))
    await user.click(screen.getByRole("option", { name: "Dark" }))
    expect(await screen.findByText("Current dark chart")).toBeVisible()

    await act(async () => finishLight?.())
    await waitFor(() => expect(finalizeLight).toHaveBeenCalledOnce())
    expect(screen.queryByText("Stale light chart")).not.toBeInTheDocument()
    expect(container.querySelectorAll(".vega-lite-render")).toHaveLength(1)
  })

  it("finalizes a Vega-Lite render that resolves after unmount", async () => {
    let finish: (() => void) | undefined
    vegaEmbedMock.mockImplementationOnce(
      (element: HTMLElement) =>
        new Promise<{ finalize: () => void }>((resolve) => {
          finish = () => {
            element.innerHTML = "<svg><text>Unmounted chart</text></svg>"
            resolve({ finalize: finalizeChart })
          }
        }),
    )
    const { unmount } = render(<VegaLiteChart source={'{"mark":"bar"}'} index={0} />)
    await waitFor(() => expect(vegaEmbedMock).toHaveBeenCalledOnce())
    const mount = vegaEmbedMock.mock.calls[0]?.[0] as HTMLElement
    unmount()
    await act(async () => finish?.())
    expect(finalizeChart).toHaveBeenCalledOnce()
    expect(mount.isConnected).toBe(false)
    expect(mount.parentElement).toBeNull()
    expect(screen.queryByText("Unmounted chart")).not.toBeInTheDocument()
  })

  it("isolates invalid, oversized, and excess Vega-Lite charts", async () => {
    const { rerender } = render(
      <MarkdownDocument content={"Before\n\n```vega-lite\nnot JSON\n```\n\nAfter"} />,
    )
    expect(
      await screen.findByText("This Vega-Lite chart could not be rendered."),
    ).toBeInTheDocument()
    expect(screen.getByText("Before")).toBeInTheDocument()
    expect(screen.getByText("After")).toBeInTheDocument()

    rerender(<MarkdownDocument content={`\`\`\`vega-lite\n${"x".repeat(50 * 1024 + 1)}\n\`\`\``} />)
    expect(screen.getByText("This chart exceeds the 50 KiB source limit.")).toBeInTheDocument()

    const charts = Array.from(
      { length: 21 },
      (_, index) => `\`\`\`vega-lite\n{"mark":"bar","description":"${index}"}\n\`\`\``,
    ).join("\n\n")
    rerender(<MarkdownDocument content={charts} />)
    expect(screen.getByText("Only the first 20 Vega-Lite charts are rendered.")).toBeInTheDocument()
    await waitFor(() => expect(vegaEmbedMock).toHaveBeenCalled())
  })

  it("renders Mermaid labels as sanitized SVG text", async () => {
    renderDiagram.mockResolvedValueOnce({
      svg: '<svg onload="alert(1)"><script>alert(1)</script><foreignObject>bad</foreignObject><text>Browser</text><path d="M0 0" /></svg>',
    })
    render(<MarkdownDocument content={"```mermaid\ngraph TD; A-->B\n```"} />)
    const diagram = await screen.findByRole("img", { name: "Mermaid diagram" })
    expect(mermaidMock.configuration).toMatchObject({
      imageLabels: false,
      securityLevel: "strict",
    })
    expect(renderDiagram).toHaveBeenCalledOnce()
    expect(diagram.querySelector("svg text")).toHaveTextContent("Browser")
    expect(diagram.querySelector("script, foreignObject, [onload]")).toBeNull()
  })

  describe.each([
    {
      name: "Mermaid diagram",
      Component: MermaidDiagram,
      source: "graph TD; A-->B",
      renderer: renderDiagram,
    },
    {
      name: "Vega-Lite chart",
      Component: VegaLiteChart,
      source: '{"mark":"bar"}',
      renderer: vegaEmbedMock,
    },
  ])("$name visibility admission", ({ name, Component, source, renderer }) => {
    let intersect: (entries: Array<{ isIntersecting: boolean }>) => void
    const observe = vi.fn()
    const disconnect = vi.fn()
    const observer = vi.fn(
      class {
        observe = observe
        disconnect = disconnect
        constructor(callback: typeof intersect) {
          intersect = callback
        }
      },
    )

    beforeEach(() => {
      vi.stubGlobal("IntersectionObserver", observer)
    })

    it("waits for intersection and keeps eligibility after source changes", async () => {
      const { rerender } = render(<Component source={source} index={0} />)
      const placeholder = screen.getByLabelText(`Waiting to render ${name}`)
      expect(placeholder).toHaveClass("diagram-loading")
      expect(observer).toHaveBeenCalledExactlyOnceWith(expect.any(Function), {
        rootMargin: "800px 0px",
      })
      expect(observe).toHaveBeenCalledWith(placeholder)
      act(() => intersect([{ isIntersecting: false }]))
      expect(renderer).not.toHaveBeenCalled()
      expect(disconnect).not.toHaveBeenCalled()
      await act(async () => intersect([{ isIntersecting: false }, { isIntersecting: true }]))
      await waitFor(() => expect(renderer).toHaveBeenCalledOnce())
      expect(disconnect).toHaveBeenCalled()
      rerender(<Component source={`${source}\n`} index={0} />)
      await waitFor(() => expect(renderer).toHaveBeenCalledTimes(2))
      expect(observer).toHaveBeenCalledOnce()
    })

    it("disconnects a waiting observer on unmount without rendering", () => {
      const { unmount } = render(<Component source={source} index={0} />)
      expect(observe).toHaveBeenCalledOnce()
      unmount()
      expect(disconnect).toHaveBeenCalledOnce()
      expect(renderer).not.toHaveBeenCalled()
    })

    it("does not observe or render over-limit blocks", async () => {
      const { rerender } = render(<Component source={source} index={20} />)
      expect(observer).not.toHaveBeenCalled()
      rerender(<Component source={"x".repeat(50 * 1024 + 1)} index={0} />)
      expect(observer).not.toHaveBeenCalled()
      expect(renderer).not.toHaveBeenCalled()
      rerender(<Component source={source} index={0} />)
      expect(observer).toHaveBeenCalledOnce()
      await act(async () => intersect([{ isIntersecting: true }]))
      await waitFor(() => expect(renderer).toHaveBeenCalledOnce())
    })

    it("renders immediately without IntersectionObserver", async () => {
      vi.stubGlobal("IntersectionObserver", undefined)
      render(<Component source={source} index={0} />)
      await waitFor(() => expect(renderer).toHaveBeenCalledOnce())
      expect(screen.queryByLabelText(`Waiting to render ${name}`)).not.toBeInTheDocument()
      expect(observer).not.toHaveBeenCalled()
    })
  })

  it("retries an invalid diagram while preserving its source", async () => {
    renderDiagram
      .mockRejectedValueOnce(new Error("bad diagram"))
      .mockResolvedValueOnce({ svg: '<svg viewBox="0 0 10 10"><text>Recovered</text></svg>' })
    render(<MarkdownDocument content={"```mermaid\ngraph TD; Broken-->\n```"} />)
    expect(await screen.findByText("This Mermaid diagram could not be rendered.")).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Retry diagram" }))
    expect(await screen.findByText("Recovered")).toBeVisible()
    expect(renderDiagram).toHaveBeenCalledTimes(2)
  })

  it("keeps the previous SVG visible until a theme refresh succeeds", async () => {
    let finishDark: ((value: { svg: string }) => void) | undefined
    renderDiagram
      .mockResolvedValueOnce({ svg: '<svg viewBox="0 0 10 10"><text>Light</text></svg>' })
      .mockImplementationOnce(
        () =>
          new Promise<{ svg: string }>((resolve) => {
            finishDark = resolve
          }),
      )
    localStorage.setItem("morsel-theme", "light")
    render(
      <ThemeProvider>
        <MarkdownDocument content={"```mermaid\ngraph TD; A-->B\n```"} />
      </ThemeProvider>,
    )
    expect(await screen.findByText("Light")).toBeVisible()
    const user = userEvent.setup()
    await user.click(screen.getByRole("combobox", { name: "Theme" }))
    await user.click(screen.getByRole("option", { name: "Dark" }))
    await screen.findByText("Refreshing diagram…")
    expect(screen.getByText("Light", { selector: "text" }).closest(".diagram-card")).toHaveClass(
      "diagram-light",
    )
    const download = mockDownload()
    const context = mockCanvas()
    await user.click(screen.getByRole("button", { name: "Download PNG" }))
    await waitFor(() => expect(download.click).toHaveBeenCalledOnce())
    expect(context.fillStyle).toBe("#ffffff")

    act(() => finishDark?.({ svg: '<svg viewBox="0 0 10 10"><text>Dark</text></svg>' }))
    expect(
      (await screen.findByText("Dark", { selector: "text" })).closest(".diagram-card"),
    ).toHaveClass("diagram-dark")
    await user.click(screen.getByRole("button", { name: "Download PNG" }))
    await waitFor(() => expect(download.click).toHaveBeenCalledTimes(2))
    expect(context.fillStyle).toBe("#111113")
    expect(mermaidMock.configuration).toMatchObject({ theme: "dark" })
  })

  it("exports the last successful light theme until a failed refresh is retried", async () => {
    renderDiagram
      .mockResolvedValueOnce({ svg: '<svg viewBox="0 0 10 10"><text>Original</text></svg>' })
      .mockRejectedValueOnce(new Error("theme failed"))
      .mockResolvedValueOnce({ svg: '<svg viewBox="0 0 10 10"><text>Retried</text></svg>' })
    localStorage.setItem("morsel-theme", "gallery")
    render(
      <ThemeProvider>
        <MarkdownDocument content={"```mermaid\ngraph TD; A-->B\n```"} />
      </ThemeProvider>,
    )
    const card = (await screen.findByText("Original")).closest(".diagram-card")
    expect(card).toHaveAttribute("data-ndv-theme", "gallery")
    const user = userEvent.setup()
    await user.click(screen.getByRole("combobox", { name: "Theme" }))
    await user.click(screen.getByRole("option", { name: "Soft reading" }))
    expect(await screen.findByText("This Mermaid diagram could not be rendered.")).toBeVisible()
    expect(screen.getByText("Original")).toBeVisible()
    expect(card).toHaveAttribute("data-ndv-theme", "gallery")
    const download = mockDownload()
    const context = mockCanvas()
    await user.click(screen.getByRole("button", { name: "Download PNG" }))
    await waitFor(() => expect(download.click).toHaveBeenCalledOnce())
    expect(context.fillStyle).toBe("#fcfaf5")
    await user.click(screen.getByRole("button", { name: "Retry diagram" }))
    expect(await screen.findByText("Retried")).toBeVisible()
    expect(card).toHaveAttribute("data-ndv-theme", "reading")
    await user.click(screen.getByRole("button", { name: "Download PNG" }))
    await waitFor(() => expect(download.click).toHaveBeenCalledTimes(2))
    expect(context.fillStyle).toBe("#f6f9f4")
  })

  it("shares and persists style changes without changing diagram source", async () => {
    const source = "flowchart LR; A-->B"
    const { container } = render(
      <MermaidLookProvider>
        <MarkdownDocument
          content={`\`\`\`mermaid\n${source}\n\`\`\`\n\n\`\`\`mermaid\nflowchart TD; C-->D\n\`\`\``}
        />
      </MermaidLookProvider>,
    )
    await waitFor(() => expect(renderDiagram).toHaveBeenCalledTimes(2))
    const control = screen.getByRole("combobox", { name: "Mermaid style" })
    expect(control).toHaveTextContent("Source style")
    expect(container.querySelector(".diagram-controls [role=combobox]")).toBeNull()
    const user = userEvent.setup()
    await user.click(control)
    await user.click(screen.getByRole("option", { name: "Hand-drawn" }))
    await waitFor(() => expect(renderDiagram).toHaveBeenCalledTimes(4))
    expect(control).toHaveTextContent("Hand-drawn")
    expect(mermaidMock.configuration).toMatchObject({ handDrawn: true, secure: ["handDrawn"] })
    expect(localStorage.getItem("morsel-mermaid-look")).toBe("handDrawn")
    expect(container.querySelector(".diagram-card > pre > code")).toHaveTextContent(source)
    expect(renderDiagram.mock.calls[2]?.[1]).toBe(source)
    await user.click(control)
    await user.click(screen.getByRole("option", { name: "Source style" }))
    await waitFor(() => expect(renderDiagram).toHaveBeenCalledTimes(6))
    expect(mermaidMock.configuration).not.toHaveProperty("handDrawn")
    expect(localStorage.getItem("morsel-mermaid-look")).toBeNull()
  })

  it("keeps a saved style through theme changes", async () => {
    localStorage.setItem("morsel-theme", "light")
    localStorage.setItem("morsel-mermaid-look", "handDrawn")
    render(
      <BaseThemeProvider>
        <MermaidLookProvider>
          <MarkdownDocument content={"```mermaid\ngraph TD; A-->B\n```"} />
        </MermaidLookProvider>
      </BaseThemeProvider>,
    )
    await screen.findByRole("img", { name: "Mermaid diagram" })
    expect(screen.getByRole("combobox", { name: "Mermaid style" })).toHaveTextContent("Hand-drawn")
    expect(mermaidMock.configuration).toMatchObject({ handDrawn: true, theme: "default" })
    const user = userEvent.setup()
    await user.click(screen.getByRole("combobox", { name: "Theme" }))
    await user.click(screen.getByRole("option", { name: "Dark" }))
    await waitFor(() => expect(renderDiagram).toHaveBeenCalledTimes(2))
    expect(mermaidMock.configuration).toMatchObject({ handDrawn: true, theme: "dark" })
  })

  it("keeps keyboard focus on the style control while rendering", async () => {
    let finishStyle: ((value: { svg: string }) => void) | undefined
    renderDiagram
      .mockResolvedValueOnce({ svg: '<svg viewBox="0 0 10 10"><text>Original</text></svg>' })
      .mockImplementationOnce(
        () =>
          new Promise<{ svg: string }>((resolve) => {
            finishStyle = resolve
          }),
      )
    render(
      <MermaidLookProvider>
        <MarkdownDocument content={"```mermaid\ngraph TD; A-->B\n```"} />
      </MermaidLookProvider>,
    )
    expect(await screen.findByText("Original")).toBeVisible()
    const control = screen.getByRole("combobox", { name: "Mermaid style" })
    const user = userEvent.setup()
    await user.click(control)
    await user.keyboard("{End}{Enter}")
    await screen.findByText("Refreshing diagram…")
    expect(control).toHaveTextContent("Hand-drawn")
    expect(control).toBeEnabled()
    await waitFor(() => expect(control).toHaveFocus())
    await act(async () =>
      finishStyle?.({ svg: '<svg viewBox="0 0 10 10"><text>Updated</text></svg>' }),
    )
    expect(await screen.findByText("Updated")).toBeVisible()
    expect(control).toHaveFocus()
  })

  it("keeps the previous SVG and retries a failed style refresh", async () => {
    renderDiagram
      .mockResolvedValueOnce({ svg: '<svg viewBox="0 0 10 10"><text>Original</text></svg>' })
      .mockRejectedValueOnce(new Error("style failed"))
      .mockResolvedValueOnce({ svg: '<svg viewBox="0 0 10 10"><text>Hand-drawn</text></svg>' })
    render(
      <MermaidLookProvider>
        <MarkdownDocument content={"```mermaid\ngraph TD; A-->B\n```"} />
      </MermaidLookProvider>,
    )
    expect(await screen.findByText("Original")).toBeVisible()
    const user = userEvent.setup()
    await user.click(screen.getByRole("combobox", { name: "Mermaid style" }))
    await user.click(screen.getByRole("option", { name: "Hand-drawn" }))
    expect(await screen.findByText("This Mermaid diagram could not be rendered.")).toBeVisible()
    expect(screen.getByText("Original")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "Retry diagram" }))
    await waitFor(() => expect(renderDiagram).toHaveBeenCalledTimes(3))
    expect(mermaidMock.configuration).toMatchObject({ handDrawn: true })
    expect(screen.queryByText("Original")).not.toBeInTheDocument()
  })

  it("discards a stale render after the source changes", async () => {
    let finishOld: ((value: { svg: string }) => void) | undefined
    let finishNew: ((value: { svg: string }) => void) | undefined
    renderDiagram
      .mockImplementationOnce(
        () =>
          new Promise<{ svg: string }>((resolve) => {
            finishOld = resolve
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<{ svg: string }>((resolve) => {
            finishNew = resolve
          }),
      )
    const { rerender } = render(
      <MarkdownDocument content={"```mermaid\ngraph TD; Old-->Result\n```"} />,
    )
    await waitFor(() => expect(renderDiagram).toHaveBeenCalledOnce())
    rerender(<MarkdownDocument content={"```mermaid\ngraph TD; New-->Result\n```"} />)
    await act(async () => finishOld?.({ svg: '<svg viewBox="0 0 10 10"><text>Old</text></svg>' }))
    await waitFor(() => expect(renderDiagram).toHaveBeenCalledTimes(2))
    expect(screen.queryByText("Old")).not.toBeInTheDocument()
    await act(async () => finishNew?.({ svg: '<svg viewBox="0 0 10 10"><text>New</text></svg>' }))
    expect(await screen.findByText("New")).toBeVisible()
  })

  it("isolates invalid, oversized, and excess Mermaid diagrams", async () => {
    renderDiagram.mockRejectedValueOnce(new Error("bad diagram"))
    const { rerender } = render(
      <MarkdownDocument content={"Before\n\n```mermaid\nbad\n```\n\nAfter"} />,
    )
    expect(
      await screen.findByText("This Mermaid diagram could not be rendered."),
    ).toBeInTheDocument()
    expect(screen.getByText("Before")).toBeInTheDocument()
    expect(screen.getByText("After")).toBeInTheDocument()

    rerender(<MarkdownDocument content={`\`\`\`mermaid\n${"x".repeat(50 * 1024 + 1)}\n\`\`\``} />)
    expect(screen.getByText("This diagram exceeds the 50 KiB source limit.")).toBeInTheDocument()

    const diagrams = Array.from(
      { length: 21 },
      (_, index) => `\`\`\`mermaid\ngraph TD; A${index}-->B\n\`\`\``,
    ).join("\n\n")
    rerender(<MarkdownDocument content={diagrams} />)
    expect(screen.getByText("Only the first 20 diagrams are rendered.")).toBeInTheDocument()
    await waitFor(() => expect(renderDiagram).toHaveBeenCalled())
  })
})
