import { getMermaidFlowchartTheme, DiagramViewer as Viewer } from "@narumitw/diagram-viewer"
import "@narumitw/diagram-viewer/styles.css"
import type { RefObject } from "react"
import { type Appearance, diagramThemeFor, type FixedThemeMode } from "../theme"

interface DiagramViewerProps {
  appearance: Appearance
  contentVersion?: Appearance
  theme: FixedThemeMode
  kind: "mermaid" | "vega-lite"
  ready?: boolean
  refreshing?: boolean
  renderError?: string
  retryRender?: () => void
  source: string
  stageRef?: RefObject<HTMLDivElement | null>
  svg?: string
}

export function DiagramViewer({ appearance, kind, theme: mode, ...props }: DiagramViewerProps) {
  const theme = diagramThemeFor(mode)
  const isChart = kind === "vega-lite"
  const graphicClassName = isChart ? "vega-lite-chart" : "mermaid-diagram"
  const background = theme
    ? getMermaidFlowchartTheme(theme).background
    : appearance === "dark"
      ? "#111113"
      : "#ffffff"
  return (
    <Viewer
      {...props}
      toolbar="classic"
      theme={theme}
      background={background}
      filename={graphicClassName}
      graphicName={isChart ? "Vega-Lite chart" : "Mermaid diagram"}
      typeLabel={isChart ? "chart" : "diagram"}
      hostManaged={isChart}
      stageClassName={graphicClassName}
      className={[isChart && "vega-lite-card", !theme && `diagram-legacy diagram-${mode}`]
        .filter(Boolean)
        .join(" ")}
    />
  )
}
