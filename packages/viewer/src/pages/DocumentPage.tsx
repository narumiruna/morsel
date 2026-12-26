import { type ReactNode, useState } from "react"
import { AppHeader } from "../components/AppHeader"
import { DocumentActions, type DocumentProps } from "../components/DocumentActions"
import { HtmlTools } from "../components/HtmlTools"
import { MarkdownDocument } from "../markdown/MarkdownDocument"
import "../styles/reader.css"

// srcdoc inherits its embedding document's CSP. A static wrapper keeps
// inline scripts out of the Morsel app and its URL out of the sandbox.
function HTMLPreview({ content }: { content: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <p role="alert">Preview unavailable. Select Raw to inspect the HTML.</p>
  return (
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
  )
}

export function DocumentPage({
  badges,
  navigation,
  lang,
  ...document
}: DocumentProps & { badges?: ReactNode; navigation?: ReactNode; lang?: string }) {
  const [raw, setRaw] = useState(false)
  const actions = { ...document, raw, onToggle: () => setRaw((value) => !value) }
  const source = (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: Raw source scrolls horizontally by keyboard.
    <pre className="raw-markdown" tabIndex={0}>
      <code>{document.content}</code>
    </pre>
  )

  if (document.format === "html") {
    return (
      <main className="html-reader" aria-label="Interactive HTML">
        <HtmlTools badges={badges} {...actions} />
        {raw ? source : <HTMLPreview content={document.content} />}
      </main>
    )
  }

  return (
    <>
      <AppHeader>
        <div className="document-meta">{badges}</div>
        <DocumentActions key={document.filename} {...actions} />
      </AppHeader>
      <main className="share-view" aria-label={document.filename} lang={lang}>
        {navigation}
        {raw ? source : <MarkdownDocument content={document.content} />}
      </main>
    </>
  )
}
