import { handDrawnLoader } from "@mermaid-js/plugin-hand-drawn/loader"
import { getMermaidFlowchartTheme } from "@narumitw/diagram-viewer"
import DOMPurify from "dompurify"
import mermaid, { type InitializeConfig } from "mermaid"
import { type Appearance, palettes, type ReaderTheme } from "../themePalette"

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

// The helper supplies geometry and light-only emphasis colors. Override just its
// theme-filled shapes, leaving Mermaid's authored fills, strokes and labels intact.
function darkFlowchartCSS(theme: ReaderTheme) {
  const colors = palettes[theme].dark
  const solid = theme === "minimal" || theme === "gallery"
  return `
    .node.ndv-emphasis > [fill^="var("] { fill: ${solid ? colors.solid : colors.surface}; }
    .node.ndv-emphasis > [stroke^="var("] { stroke: ${colors.solid}; }
    .node.ndv-emphasis > text:not([fill]) { fill: ${solid ? colors.paper : colors.ink}; }
    .node.ndv-emphasis > rect { outline-color: ${colors.solid}; }
    .edgeLabel text { stroke: ${colors.paper}; }
  `
}

export function renderMermaid(
  source: string,
  appearance: Appearance,
  diagramTheme: ReaderTheme = "minimal",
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
        handDrawn: false,
      }
      mermaid.initialize(config)
      const plainStyle = (await usesPlainSourceStyle(source))
        ? { handDrawn: false, secure: ["handDrawn"] }
        : undefined
      const type = mermaid.detectType(source)
      const colors = palettes[diagramTheme][appearance]
      const darkMode = appearance === "dark"
      // SVG downloads use this markup directly. :root paints only standalone SVGs,
      // so the inline diagram keeps the viewer's canvas (including Drafting's grid).
      function finish(svg: string, rules = "") {
        const style = `<style>#${id}:root { background-color: ${colors.paper}; } ${rules}</style>`
        return sanitizeMermaidSVG(svg.replace(/<\/svg>$/, () => `${style}</svg>`))
      }

      if (/^flowchart(?:-v2|-elk)?$/.test(type)) {
        // Mermaid 13 ignores themeCSS. Embed only the helper's trusted rules, not its look.
        const { theme, themeVariables, layout, flowchart, themeCSS } =
          getMermaidFlowchartTheme(diagramTheme).config
        const variables = {
          ...themeVariables,
          primaryBorderColor: colors.line,
          clusterBkg: colors.surface,
          clusterBorder: colors.line,
          ...(darkMode && {
            darkMode,
            background: colors.paper,
            primaryColor: colors.paper,
            nodeTextColor: colors.ink,
            primaryTextColor: colors.ink,
            lineColor: colors.line,
            edgeLabelBackground: colors.paper,
          }),
        }
        const { svg } = await mermaid.render(id, source, {
          config: { theme, themeVariables: variables, layout, flowchart, ...plainStyle },
        })
        const overrides = darkMode ? darkFlowchartCSS(diagramTheme) : ""
        return finish(svg, `#${id} { ${themeCSS} ${overrides} ${emphasisLabels} }`)
      }
      if (type === "sequence") {
        const { fontFamily } = getMermaidFlowchartTheme(diagramTheme).config.themeVariables
        const { svg } = await mermaid.render(id, source, {
          config: {
            theme: "base",
            themeVariables: {
              darkMode,
              fontFamily,
              background: colors.paper,
              primaryColor: colors.surface,
              primaryTextColor: colors.ink,
              actorBkg: colors.surface,
              actorBorder: colors.line,
              actorTextColor: colors.ink,
              signalColor: colors.line,
              signalTextColor: colors.ink,
              noteBkgColor: colors.paper,
              noteBorderColor: colors.line,
              noteTextColor: colors.ink,
            },
            ...plainStyle,
          },
        })
        return finish(svg)
      }
      const { svg } = plainStyle
        ? await mermaid.render(id, source, { config: plainStyle })
        : await mermaid.render(id, source)
      return finish(svg)
    } finally {
      document.getElementById(id)?.remove()
    }
  })
}
