import {
  CheckIcon,
  ClipboardCopyIcon,
  DownloadIcon,
  EyeOpenIcon,
  FileTextIcon,
  Link2Icon,
  OpenInNewWindowIcon,
} from "@radix-ui/react-icons"
import { Flex, Heading, Separator, Text } from "@radix-ui/themes"
import { type ReactNode, useState } from "react"
import { ActionButton } from "../components/ActionButton"
import { MarkdownDocument } from "../markdown/MarkdownDocument"

async function copyText(value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value)
    return
  } catch {
    const input = document.createElement("textarea")
    input.value = value
    input.setAttribute("readonly", "")
    input.style.position = "fixed"
    input.style.opacity = "0"
    document.body.append(input)
    input.select()
    const copied = document.execCommand("copy")
    input.remove()
    if (!copied) throw new Error("copy failed")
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
  link.click()
  URL.revokeObjectURL(href)
}

// srcdoc inherits its embedding document's CSP. A static wrapper keeps
// inline scripts out of the Morsel app and its URL out of the sandbox.
function HTMLPreview({ content }: { content: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <p role="alert">Preview unavailable. Select Raw to inspect the HTML.</p>
  return (
    <>
      <p className="html-warning">
        This page runs code from the author. Do not enter sensitive information. Downloaded HTML
        runs outside this sandbox.
      </p>
      <iframe
        className="html-preview"
        title="Isolated HTML preview"
        src="/html-frame.html"
        referrerPolicy="no-referrer"
        onLoad={({ currentTarget }) => {
          const frame = currentTarget.contentDocument?.querySelector("iframe")
          if (frame?.getAttribute("sandbox") !== "allow-scripts") {
            setFailed(true)
            return
          }
          frame.srcdoc = content
        }}
      />
    </>
  )
}

export function DocumentPage({
  content,
  format = "markdown",
  filename,
  badges,
  navigation,
  sourceUrl,
}: {
  content: string
  format?: "html" | "markdown"
  filename: string
  badges?: ReactNode
  navigation?: ReactNode
  sourceUrl?: string
}) {
  const language = format === "html" ? "HTML" : "Markdown"
  const [raw, setRaw] = useState(false)
  const [feedback, setFeedback] = useState("")

  const perform = async (message: string, action: () => void | Promise<void>) => {
    try {
      await action()
      setFeedback(message)
    } catch {
      setFeedback("Action failed")
    }
  }

  return (
    <section className="share-view" aria-labelledby="document-title">
      <div className="document-header">
        <Flex justify="between" align="center" gap="4" wrap="wrap">
          <div>
            <Heading id="document-title" size="6">
              Morsel
            </Heading>
            {badges && (
              <Flex gap="2" mt="2" wrap="wrap">
                {badges}
              </Flex>
            )}
          </div>
          <Flex gap="2" wrap="wrap" className="document-actions">
            <ActionButton
              label={raw ? "Show rendered document" : `Show raw ${language}`}
              variant="soft"
              onClick={() => setRaw((value) => !value)}
            >
              {raw ? <EyeOpenIcon /> : <FileTextIcon />}
              {raw ? "Rendered" : "Raw"}
            </ActionButton>
            <ActionButton
              label={`Copy ${language}`}
              variant="soft"
              onClick={() => void perform(`${language} copied`, () => copyText(content))}
            >
              <ClipboardCopyIcon />
            </ActionButton>
            <ActionButton
              label={`Download ${language}`}
              variant="soft"
              onClick={() =>
                void perform("Download started", () => downloadDocument(content, filename, format))
              }
            >
              <DownloadIcon />
            </ActionButton>
            <ActionButton
              label="Copy URL"
              variant="soft"
              onClick={() => void perform("URL copied", () => copyText(window.location.href))}
            >
              <Link2Icon />
            </ActionButton>
            {sourceUrl && (
              <ActionButton label="Open on GitHub" variant="soft" asChild>
                <a href={sourceUrl} target="_blank" rel="noopener noreferrer">
                  <OpenInNewWindowIcon />
                  GitHub
                </a>
              </ActionButton>
            )}
          </Flex>
        </Flex>
        <Text className="action-feedback" role="status" aria-live="polite" size="2" color="green">
          {feedback && (
            <>
              <CheckIcon /> {feedback}
            </>
          )}
        </Text>
      </div>
      <Separator size="4" />
      {navigation}
      {raw ? (
        <pre className="raw-markdown">
          <code>{content}</code>
        </pre>
      ) : format === "html" ? (
        <HTMLPreview content={content} />
      ) : (
        <MarkdownDocument content={content} />
      )}
    </section>
  )
}
