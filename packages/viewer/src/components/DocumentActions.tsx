import {
  ClipboardCopyIcon,
  DownloadIcon,
  EyeOpenIcon,
  FileTextIcon,
  Link2Icon,
  OpenInNewWindowIcon,
} from "@radix-ui/react-icons"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { ActionButton } from "./ActionButton"

async function copyText(value: string, isCurrent: () => boolean): Promise<void> {
  try {
    await navigator.clipboard.writeText(value)
  } catch {
    if (!isCurrent()) return
    const previous = document.activeElement
    const input = document.createElement("textarea")
    input.value = value
    input.setAttribute("readonly", "")
    input.style.position = "fixed"
    input.style.opacity = "0"
    const container = previous?.closest("dialog[open]") ?? document.body
    container.append(input)
    try {
      input.select()
      if (!document.execCommand("copy")) throw new Error("copy failed")
    } finally {
      input.remove()
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true })
    }
  }
}

function downloadDocument(content: string, filename: string, format: "html" | "markdown"): void {
  const href = URL.createObjectURL(
    new Blob([content], {
      type: format === "html" ? "application/octet-stream" : "text/markdown;charset=utf-8",
    }),
  )
  const link = document.createElement("a")
  link.href = href
  link.download = filename
  try {
    link.click()
  } finally {
    URL.revokeObjectURL(href)
  }
}

export type DocumentProps = {
  content: string
  format?: "html" | "markdown"
  filename: string
  sourceUrl?: string
}

export type DocumentActionsProps = DocumentProps & { raw: boolean; onToggle: () => void }

export function DocumentActions({
  content,
  format = "markdown",
  filename,
  sourceUrl,
  raw,
  onToggle,
}: DocumentActionsProps) {
  const html = format === "html"
  const language = html ? "HTML" : "Markdown"
  // HTML actions have visible labels. A tooltip would consume Escape before the dialog.
  const button = { variant: "ghost", tooltip: !html } as const
  const [feedback, setFeedback] = useState("")
  const latest = useRef(0)

  useLayoutEffect(
    () => () => {
      latest.current++
    },
    [],
  )

  useEffect(() => {
    if (!feedback) return
    const timeout = window.setTimeout(() => setFeedback(""), 3000)
    return () => window.clearTimeout(timeout)
  }, [feedback])

  const perform = async (
    message: string,
    action: (isCurrent: () => boolean) => void | Promise<void>,
  ) => {
    const id = ++latest.current
    const isCurrent = () => id === latest.current
    setFeedback("")
    try {
      await action(isCurrent)
      if (isCurrent()) setFeedback(message)
    } catch {
      if (isCurrent()) setFeedback("Action failed")
    }
  }

  return (
    <>
      <div className="document-actions">
        <ActionButton
          label={raw ? "Show rendered document" : `Show raw ${language}`}
          {...button}
          onClick={onToggle}
        >
          {raw ? <EyeOpenIcon /> : <FileTextIcon />}
          {raw ? "Rendered" : "Raw"}
        </ActionButton>
        <ActionButton
          label={`Copy ${language}`}
          {...button}
          onClick={() =>
            void perform(`${language} copied`, (isCurrent) => copyText(content, isCurrent))
          }
        >
          <ClipboardCopyIcon />
          {html && "Copy HTML"}
        </ActionButton>
        <ActionButton
          label={`Download ${language}`}
          {...button}
          onClick={() =>
            void perform("Download started", () => downloadDocument(content, filename, format))
          }
        >
          <DownloadIcon />
          {html && "Download HTML"}
        </ActionButton>
        <ActionButton
          label="Copy URL"
          {...button}
          onClick={() =>
            void perform("URL copied", (isCurrent) => copyText(window.location.href, isCurrent))
          }
        >
          <Link2Icon />
          {html && "Copy URL"}
        </ActionButton>
        {sourceUrl && (
          <ActionButton label="Open on GitHub" variant="ghost" asChild>
            <a href={sourceUrl} target="_blank" rel="noopener noreferrer">
              <OpenInNewWindowIcon /> GitHub
            </a>
          </ActionButton>
        )}
      </div>
      <span className="action-feedback" role="status">
        {feedback}
      </span>
    </>
  )
}
