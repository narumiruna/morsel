import { Button, Flex, Text } from "@radix-ui/themes"
import { type FormEvent, useEffect, useId, useRef, useState } from "react"
import { useAccountSession } from "./AccountSession"
import { AccountError, accountRequest, checkAccount } from "./accountApi"
import type { ShareMutation } from "./ShareManagement"

export function HTMLUpload({
  disabled,
  mutate,
  onCreated,
}: {
  disabled: boolean
  mutate: ShareMutation
  onCreated: () => void
}) {
  const { expectedAccount, expire } = useAccountSession()
  const legendId = useId()
  const fileInput = useRef<HTMLInputElement>(null)
  const copyRequest = useRef<AbortController | null>(null)
  const [url, setURL] = useState("")
  const [feedback, setFeedback] = useState("")
  const [error, setError] = useState("")

  useEffect(() => () => copyRequest.current?.abort(), [])

  function resetFeedback() {
    copyRequest.current?.abort()
    setError("")
    setURL("")
    setFeedback("")
  }

  async function copyLink(button: HTMLButtonElement) {
    copyRequest.current?.abort()
    const controller = new AbortController()
    copyRequest.current = controller
    const { signal } = controller
    try {
      await accountRequest("account", { expectedAccount, signal })
      if (signal.aborted || !button.isConnected) return
      checkAccount(expectedAccount)
    } catch (failure) {
      if (signal.aborted || !button.isConnected || !expectedAccount.isCurrent()) return
      if (failure instanceof AccountError && failure.status === 401) expire()
      else setFeedback("Could not verify your account. Try again.")
      return
    }

    let message = "Link copied."
    try {
      await navigator.clipboard.writeText(url)
    } catch {
      message = "Select the share URL and copy it manually."
    }
    if (!signal.aborted && button.isConnected && expectedAccount.isCurrent()) setFeedback(message)
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const file = fileInput.current?.files?.[0]
    if (disabled || !file) return
    if (!/\.html?$/i.test(file.name) || !file.size) {
      setError("Choose a non-empty .html or .htm file.")
      fileInput.current?.focus()
      return
    }
    const fields = new FormData(form)
    setError("")
    void mutate(async (signal, csrf) => {
      let content: string
      try {
        content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer())
      } catch {
        setError("Could not read this file. Save it as UTF-8 and try again.")
        return
      }
      const result = await accountRequest<{ share_url: string }>("account/shares", {
        method: "POST",
        csrf,
        signal,
        expectedAccount,
        body: {
          format: "html",
          content,
          expires_in: Number(fields.get("expires_in")) || undefined,
          max_views: Number(fields.get("max_views")) || undefined,
        },
      }).catch((failure: unknown) => {
        if (failure instanceof AccountError && failure.status < 500) throw failure
        throw new AccountError(
          503,
          "upload_uncertain",
          "Upload not confirmed. Check Shares before trying again.",
        )
      })
      if (signal.aborted) return
      form.reset()
      setURL(result.share_url)
      setFeedback("HTML share created. Anyone with the link can open it.")
      onCreated()
    }, "Uploading HTML…")
  }

  return (
    <>
      <form aria-labelledby={legendId} onSubmit={submit}>
        <fieldset disabled={disabled}>
          <legend id={legendId}>HTML share</legend>
          <label
            className="html-drop"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault()
              const input = fileInput.current
              if (!input || disabled) return
              resetFeedback()
              if (event.dataTransfer.files.length !== 1) {
                input.value = ""
                setError("Drop one HTML file at a time.")
                input.focus()
                return
              }
              input.files = event.dataTransfer.files
            }}
          >
            Choose or drop an HTML file
            <input
              ref={fileInput}
              type="file"
              accept=".html,.htm"
              required
              aria-describedby="html-help html-error"
              aria-invalid={!!error}
              onChange={resetFeedback}
            />
          </label>
          <Text as="span" size="2" id="html-help">
            Use a single UTF-8 file with inline CSS and JavaScript. External resources are blocked.
          </Text>
          <div aria-live="polite" className="account-error" id="html-error">
            {error}
          </div>
          <Flex gap="3" wrap="wrap">
            <label>
              Expires in seconds (optional)
              <input type="number" name="expires_in" min="1" max="315360000" placeholder="Never" />
            </label>
            <label>
              Maximum views (optional)
              <input
                type="number"
                name="max_views"
                min="1"
                max={Number.MAX_SAFE_INTEGER}
                placeholder="Unlimited"
              />
            </label>
          </Flex>
          <Button highContrast type="submit">
            Create HTML share
          </Button>
        </fieldset>
      </form>
      <div role="status">{feedback}</div>
      {url && (
        <Flex direction="column" gap="2">
          <label>
            Share URL
            <input readOnly value={url} onFocus={(event) => event.currentTarget.select()} />
          </label>
          <Button
            type="button"
            variant="soft"
            highContrast
            onClick={(event) => void copyLink(event.currentTarget)}
          >
            Copy HTML link
          </Button>
        </Flex>
      )}
    </>
  )
}
