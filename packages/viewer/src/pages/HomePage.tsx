import { ArrowRightIcon, ArrowTopRightIcon, Link2Icon } from "@radix-ui/react-icons"
import { Button, Heading, Link, Text } from "@radix-ui/themes"
import { type FormEvent, useRef, useState } from "react"
import { parseDocumentUrl } from "../documentUrl"
import "../styles/home.css"

export function HomePage() {
  const [value, setValue] = useState("")
  const [invalid, setInvalid] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const opening = useRef(false)

  function openDocument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (opening.current) return
    const path = parseDocumentUrl(value, window.location.origin)
    if (!path) {
      setInvalid(true)
      input.current?.focus()
      return
    }
    opening.current = true
    // Route once, without a validation read or a full page reload.
    window.history.pushState({}, "", path)
    window.dispatchEvent(new PopStateEvent("popstate"))
  }

  return (
    <section className="home-page" aria-labelledby="home-heading">
      <Heading as="h1" size="7" id="home-heading">
        Open a document
      </Heading>
      <Text as="p" color="gray">
        Read a Morsel share or a GitHub Gist.
      </Text>
      <form className="document-entry" method="post" noValidate onSubmit={openDocument}>
        <label htmlFor="document-url">Document URL</label>
        <div className="document-entry-row">
          <div className="document-input">
            <Link2Icon width="18" height="18" aria-hidden="true" />
            <input
              ref={input}
              id="document-url"
              type="text"
              inputMode="url"
              enterKeyHint="go"
              placeholder="Paste a link here"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={value}
              aria-invalid={invalid}
              aria-describedby={
                invalid ? "document-url-hint document-url-error" : "document-url-hint"
              }
              onChange={(event) => {
                setValue(event.target.value)
                setInvalid(false)
              }}
            />
          </div>
          <Button type="submit" size="3" color="gray" highContrast aria-label="Open document">
            Open <ArrowRightIcon aria-hidden="true" />
          </Button>
        </div>
        {invalid && (
          <Text as="p" id="document-url-error" className="document-entry-error" role="alert">
            Enter a supported document URL. Check the complete share token or Gist ID, use this
            site's share address or HTTPS gist.github.com, and remove extra paths, queries, or
            fragments.
          </Text>
        )}
        <details>
          <summary>Supported links</summary>
          <p id="document-url-hint">
            Use a share URL from this site (<code>/s/token</code> or <code>/#/s/token</code>), a
            viewer URL (<code>/gist/#id</code>), or <code>https://gist.github.com/owner/id</code>.
          </p>
        </details>
      </form>
      <a className="example-link" href="/example?story=kyoto">
        <img src="/kyoto.webp" width="1200" height="500" alt="" />
        <span>
          <small>Example document</small>
          <strong>Field notes: Kyoto</strong>
          No account or link needed.
        </span>
        <ArrowTopRightIcon width="18" height="18" aria-hidden="true" />
      </a>
      <Text as="p" color="gray" size="2">
        More examples: <Link href="/example">Film schedule</Link> ·{" "}
        <Link href="/example?format=html">Interactive calculator</Link>
      </Text>
    </section>
  )
}
