import { DiagramViewer as Viewer } from "@narumitw/diagram-viewer"
import "@narumitw/diagram-viewer/styles.css"
import type { CSSProperties, RefObject } from "react"
import { type Appearance, palettes, type ReaderTheme } from "../themePalette"

interface DiagramViewerProps {
  appearance: Appearance
  contentVersion?: Appearance
  theme: ReaderTheme
  kind: "mermaid" | "vega-lite"
  ready?: boolean
  refreshing?: boolean
  renderError?: string
  retryRender?: () => void
  source: string
  stageRef?: RefObject<HTMLDivElement | null>
  svg?: string
}

export function DiagramViewer({ appearance, kind, theme, ...props }: DiagramViewerProps) {
  // Use the last successful render, not a pending or failed theme change.
  const colors = palettes[theme][appearance]
  const isChart = kind === "vega-lite"
  const graphicClassName = isChart ? "vega-lite-chart" : "mermaid-diagram"
  const style = {
    colorScheme: appearance,
    "--ndv-background": colors.paper,
    "--ndv-foreground": colors.ink,
    "--ndv-border": colors.border,
    "--ndv-control": colors.surface,
    "--ndv-focus": colors.link,
  } as CSSProperties
  return (
    <Viewer
      {...props}
      toolbar="classic"
      theme={theme}
      style={style}
      background={colors.paper}
      filename={graphicClassName}
      graphicName={isChart ? "Vega-Lite chart" : "Mermaid diagram"}
      typeLabel={isChart ? "chart" : "diagram"}
      hostManaged={isChart}
      stageClassName={graphicClassName}
      className={isChart ? "vega-lite-card" : undefined}
    />
  )
}
