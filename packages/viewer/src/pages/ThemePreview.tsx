import { FileTextIcon, Share2Icon } from "@radix-ui/react-icons"
import { useEffect, useId, useRef } from "react"
import { MarkdownDocument } from "../markdown/MarkdownDocument"
import { defaultsToHandDrawn, renderMermaid } from "../markdown/mermaidRenderer"
import { diagramThemeFor, useAppearance, useDiagramTheme, useThemeLabel } from "../theme"

const workflow = `---
config:
  flowchart:
    minNodeWidth: 44
    rankSpacing: 36
    padding: 10
---
flowchart LR
  D[Draft] --> R[Review] --> P[Publish]
  class R ndv-emphasis`

export function ThemePreview() {
  const workflowId = useId()
  const diagram = useRef<HTMLDivElement>(null)
  const appearance = useAppearance()
  const theme = diagramThemeFor(useDiagramTheme())
  const label = useThemeLabel()

  useEffect(() => {
    const target = diagram.current
    if (!target) return
    let active = true
    void renderMermaid(workflow, appearance, theme).then(
      (svg) => {
        // The reader renderer returns sanitized SVG, not the Markdown source.
        if (active) target.innerHTML = svg
      },
      () => {
        if (active) target.textContent = "Draft → Review → Publish"
      },
    )
    return () => {
      active = false
    }
  }, [appearance, theme])

  return (
    <section className="theme-preview" aria-label="Theme preview">
      <div className="preview-caption">
        <FileTextIcon aria-hidden="true" /> update.md
        <strong>{label}</strong>
      </div>
      <MarkdownDocument
        content={`## Publish a note

Write your **release notes** in \`update.md\`. Follow the [publishing workflow](#${workflowId}) to share the draft with your team.

> Keep each update focused on one change.`}
      />
      <figure id={workflowId} className="preview-workflow">
        <figcaption className="preview-caption">
          <Share2Icon aria-hidden="true" /> Mermaid
          <span>{defaultsToHandDrawn(theme) ? "Hand-drawn" : "Classic"}</span>
        </figcaption>
        <div
          key={theme ?? appearance}
          className="preview-diagram"
          role="img"
          aria-label="Draft, then review, then publish"
          ref={diagram}
        />
      </figure>
    </section>
  )
}
