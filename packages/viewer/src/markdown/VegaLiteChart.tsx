import { ExclamationTriangleIcon, ReloadIcon } from "@radix-ui/react-icons"
import { Button, Callout } from "@radix-ui/themes"
import { useEffect, useRef, useState } from "react"
import { useAppearance, useDiagramTheme } from "../theme"
import type { Appearance, ReaderTheme } from "../themePalette"
import { DiagramViewer } from "./DiagramViewer"
import { useDiagramVisibility } from "./useDiagramVisibility"
import { maxVegaLiteBytes, renderVegaLite } from "./vegaLiteRenderer"

export const maxVegaLiteCharts = 20
export { maxVegaLiteBytes }

function ChartError({
  message,
  onRetry,
  source,
}: {
  message: string
  onRetry?: () => void
  source: string
}) {
  return (
    <Callout.Root color="red" role="alert" className="vega-lite-error">
      <Callout.Icon>
        <ExclamationTriangleIcon />
      </Callout.Icon>
      <div>
        <p>{message}</p>
        {onRetry && (
          <Button type="button" variant="soft" onClick={onRetry}>
            <ReloadIcon /> Retry chart
          </Button>
        )}
        <details>
          <summary>Show chart source</summary>
          <pre>
            <code>{source}</code>
          </pre>
        </details>
      </div>
    </Callout.Root>
  )
}

export function VegaLiteChart({ source, index }: { source: string; index: number }) {
  const byteLength = new TextEncoder().encode(source).byteLength
  const withinLimits = index < maxVegaLiteCharts && byteLength <= maxVegaLiteBytes

  const { pending, eligible } = useDiagramVisibility(withinLimits)

  if (index >= maxVegaLiteCharts) {
    return (
      <ChartError
        message={`Only the first ${maxVegaLiteCharts} Vega-Lite charts are rendered.`}
        source={source}
      />
    )
  }
  if (byteLength > maxVegaLiteBytes) {
    return <ChartError message="This chart exceeds the 50 KiB source limit." source={source} />
  }
  if (!eligible) {
    return (
      <div
        ref={pending}
        className="diagram-loading"
        role="status"
        aria-label="Waiting to render Vega-Lite chart"
      />
    )
  }
  return <MountedChart key={source} source={source} />
}

function MountedChart({ source }: { source: string }) {
  const appearance = useAppearance()
  const theme = useDiagramTheme()
  const chart = useRef<HTMLDivElement>(null)
  const dispose = useRef<(() => void) | undefined>(undefined)
  const [result, setResult] = useState<{
    appearance: Appearance
    theme: ReaderTheme
  }>()
  const [error, setError] = useState("")
  const [retry, setRetry] = useState(0)

  useEffect(() => () => dispose.current?.(), [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: Retry is an explicit render generation.
  useEffect(() => {
    const target = chart.current
    if (!target) return
    setError("")
    // A frame-only change must not reset the chart's live inputs.
    if (result?.appearance === appearance) {
      if (result.theme !== theme) setResult({ appearance, theme })
      return
    }

    let pending = true
    const mount = document.createElement("div")
    mount.className = "vega-lite-render"
    if (result) {
      mount.style.position = "absolute"
      mount.style.visibility = "hidden"
    }
    target.append(mount)
    void renderVegaLite(mount, source, appearance).then(
      ({ finalize }) => {
        if (!pending) {
          finalize()
          return
        }
        pending = false
        dispose.current?.()
        dispose.current = () => {
          finalize()
          mount.remove()
        }
        mount.style.position = ""
        mount.style.visibility = ""
        setResult({ appearance, theme })
      },
      () => {
        mount.remove()
        if (pending) setError("This Vega-Lite chart could not be rendered.")
      },
    )
    return () => {
      if (pending) mount.remove()
      pending = false
    }
  }, [appearance, result, retry, source, theme])

  function retryRender() {
    setError("")
    setRetry((value) => value + 1)
  }

  if (error && !result) {
    return <ChartError message={error} source={source} onRetry={retryRender} />
  }

  return (
    <DiagramViewer
      appearance={result?.appearance ?? appearance}
      theme={result?.theme ?? theme}
      kind="vega-lite"
      contentVersion={result?.appearance}
      ready={!!result}
      refreshing={!!result && result.appearance !== appearance && !error}
      renderError={error}
      retryRender={retryRender}
      source={source}
      stageRef={chart}
    />
  )
}
