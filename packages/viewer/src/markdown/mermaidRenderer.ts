import { handDrawnLoader } from "@mermaid-js/plugin-hand-drawn/loader"
import { type DiagramTheme, getMermaidFlowchartTheme } from "@narumitw/diagram-viewer"
import DOMPurify from "dompurify"
import mermaid, { type InitializeConfig } from "mermaid"
import type { Appearance } from "../theme"

export const maxMermaidBytes = 50 * 1024

let nextDiagramID = 0
let handDrawnRegistered = false
let renderQueue: Promise<void> = Promise.resolve()

function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const result = renderQueue.then(job, job)
  renderQueue = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}

function hasUnsafeCssReference(value: string): boolean {
  if (value.includes("\\") || /@import/i.test(value)) return true
  for (const match of value.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) {
    if (!match[1]?.trim().startsWith("#")) return true
  }
  return false
}

export function sanitizeMermaidSVG(svg: string): string {
  const sanitized = DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ["foreignObject", "script"],
    FORBID_ATTR: ["href", "xlink:href"],
  })
  const holder = document.createElement("div")
  holder.innerHTML = sanitized
  for (const element of holder.querySelectorAll("*")) {
    if (
      element.tagName.toLowerCase() === "style" &&
      hasUnsafeCssReference(element.textContent ?? "")
    ) {
      element.remove()
      continue
    }
    for (const attribute of [...element.attributes]) {
      if (hasUnsafeCssReference(attribute.value)) element.removeAttribute(attribute.name)
    }
  }
  return holder.innerHTML
}

// Mermaid 13 aliases only look: handDrawn. A later Classic or Neo directive must
// still cancel an earlier hand-drawn setting in the same scope.
async function usesPlainSourceStyle(source: string): Promise<boolean> {
  if (!source.includes("look")) return false
  const { config, diagramType } = await mermaid.parse(source)
  if ("handDrawn" in config) return false

  const section = diagramType.replace(/(-v2|-elk|Diagram)$/, "")
  const scoped = config[section as keyof typeof config]
  const look = scoped && typeof scoped === "object" && "look" in scoped ? scoped.look : config.look
  return look === "classic" || look === "neo"
}

// Only use the helper's contrasting label on a theme-filled shape. Author fills
// and hand-drawn hatching keep the diagram's ordinary or explicit text color.
const emphasisLabels = `
  .node.ndv-emphasis:not(:has(> [fill^="var("])) > text:not([fill]) { fill: inherit; }
  .node.ndv-emphasis > g:has(> path[stroke="var(--_mb)"]) ~ text {
    &:not([font-weight]) { font-weight: bold; }
  }
`

export function defaultsToHandDrawn(theme?: DiagramTheme) {
  return theme === "reading"
}

export function renderMermaid(
  source: string,
  appearance: Appearance,
  diagramTheme?: DiagramTheme,
): Promise<string> {
  return enqueue(async () => {
    if (!handDrawnRegistered) {
      await mermaid.registerPlugins([handDrawnLoader])
      handDrawnRegistered = true
    }
    const id = `morsel-mermaid-${++nextDiagramID}`
    try {
      const config: InitializeConfig & { handDrawn: boolean } = {
        startOnLoad: false,
        securityLevel: "strict",
        suppressErrorRendering: true,
        maxTextSize: maxMermaidBytes,
        theme: appearance === "dark" ? "dark" : "default",
        imageLabels: false,
        handDrawn: defaultsToHandDrawn(diagramTheme),
      }
      mermaid.initialize(config)
      const plainStyle = (await usesPlainSourceStyle(source))
        ? { handDrawn: false, secure: ["handDrawn"] }
        : undefined
      if (diagramTheme && /^flowchart(?:-v2|-elk)?$/.test(mermaid.detectType(source))) {
        // Mermaid 13 ignores themeCSS. Embed only the helper's trusted rules, not its look.
        const { theme, themeVariables, layout, flowchart, themeCSS } =
          getMermaidFlowchartTheme(diagramTheme).config
        const { svg } = await mermaid.render(id, source, {
          config: { theme, themeVariables, layout, flowchart, ...plainStyle },
        })
        const style = `<style>#${id} { ${themeCSS} ${emphasisLabels} }</style>`
        return sanitizeMermaidSVG(svg.replace(/<\/svg>$/, () => `${style}</svg>`))
      }
      const { svg } = plainStyle
        ? await mermaid.render(id, source, { config: plainStyle })
        : await mermaid.render(id, source)
      return sanitizeMermaidSVG(svg)
    } finally {
      document.getElementById(id)?.remove()
    }
  })
}
