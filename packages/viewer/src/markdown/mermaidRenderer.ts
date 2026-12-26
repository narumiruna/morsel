import { handDrawnLoader } from "@mermaid-js/plugin-hand-drawn/loader"
import DOMPurify from "dompurify"
import mermaid from "mermaid"
import type { Appearance } from "../theme"
import type { MermaidLook } from "./mermaidLook"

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

export function renderMermaid(
  source: string,
  appearance: Appearance,
  look?: MermaidLook,
): Promise<string> {
  return enqueue(async () => {
    if (!handDrawnRegistered) {
      await mermaid.registerPlugins([handDrawnLoader])
      handDrawnRegistered = true
    }
    const id = `morsel-mermaid-${++nextDiagramID}`
    try {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        suppressErrorRendering: true,
        maxTextSize: maxMermaidBytes,
        theme: appearance === "dark" ? "dark" : "default",
        imageLabels: false,
        ...(look && {
          handDrawn: look === "handDrawn",
          // Reader preferences override source directives without weakening the default security rules.
          secure: ["handDrawn"],
        }),
      })
      const rendered =
        !look && (await usesPlainSourceStyle(source))
          ? await mermaid.render(id, source, { config: { secure: ["handDrawn"] } })
          : await mermaid.render(id, source)
      return sanitizeMermaidSVG(rendered.svg)
    } finally {
      document.getElementById(id)?.remove()
    }
  })
}
