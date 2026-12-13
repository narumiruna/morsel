import { Button, Card, Flex, Heading, Text, VisuallyHidden } from "@radix-ui/themes"
import { useEffect, useId, useRef, useState } from "react"
import { useAccountSession } from "./AccountSession"
import { AccountError, accountErrorMessage, accountRequest, checkAccount } from "./accountApi"
import type { AccountMutation } from "./ShareManagement"
import "./storage.css"

const providers = { postgres: "PostgreSQL", s3: "Amazon S3", r2: "Cloudflare R2" } as const
type Provider = keyof typeof providers
type Location = {
  id: string
  provider: "s3" | "r2"
  bucket: string
  region: string
  endpoint: string
}
type Settings = { cloud_enabled: boolean; active_id: string | null; locations: Location[] }
const path = "account/storage"

export function storageErrorMessage(error: unknown) {
  if (!(error instanceof AccountError) || error.status === 401 || error.status === 403)
    return accountErrorMessage(error)
  switch (error.code) {
    case "invalid_storage":
      return "Check the bucket, location and credentials, then try again."
    case "storage_check_failed":
      return "Connection failed. Check the bucket, credentials and permissions to write, read and delete objects."
    case "storage_unavailable":
      return "Storage is unavailable. Try again later."
    default:
      return "Could not confirm the storage settings. Reload the page and try again."
  }
}

function locationName(location: Location) {
  return `${location.bucket} · ${location.provider === "s3" ? location.region : location.endpoint}`
}

function storageInput(
  form: HTMLFormElement,
  provider: Provider,
  saved?: Location,
  rotate?: boolean,
) {
  if (provider === "postgres") return { provider }
  if (saved && !rotate) return { provider, id: saved.id }
  const data = new FormData(form)
  return {
    provider,
    bucket: saved?.bucket ?? data.get("bucket"),
    ...(provider === "s3"
      ? { region: saved?.region ?? data.get("region") }
      : { endpoint: saved?.endpoint ?? data.get("endpoint") }),
    access_key_id: data.get("access_key_id"),
    secret_access_key: data.get("secret_access_key"),
    session_token: data.get("session_token") || undefined,
  }
}

export function StorageSettings({
  busy,
  canVerify,
  mutate,
  sessionSignal,
  onEdit,
  onNotice,
}: {
  busy: boolean
  canVerify: boolean
  mutate: (action: Parameters<AccountMutation>[0], label: string) => Promise<boolean>
  sessionSignal: AbortSignal
  onEdit: () => void
  onNotice: (message: string) => void
}) {
  const { expectedAccount, expire } = useAccountSession()
  const id = useId()
  const [settings, setSettings] = useState<Settings | null>(null)
  const [error, setError] = useState("")
  const [retry, setRetry] = useState(0)
  const [choice, setChoice] = useState<{ provider: Provider; id?: string; rotate?: boolean }>()
  const [announcement, setAnnouncement] = useState("")
  const timer = useRef<number | undefined>(undefined)
  const submitter = useRef<HTMLElement | null>(null)

  // Disabling the fieldset can drop keyboard focus while the request runs.
  useEffect(() => {
    if (busy) return
    if (document.activeElement === document.body) submitter.current?.focus()
    submitter.current = null
  }, [busy])

  // biome-ignore lint/correctness/useExhaustiveDependencies: retry repeats only the settings GET.
  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([sessionSignal, controller.signal])
    void accountRequest<Settings>(path, { signal, expectedAccount })
      .then((next) => {
        if (!signal.aborted && expectedAccount.isCurrent()) setSettings(next)
      })
      .catch((failure: unknown) => {
        if (signal.aborted || !expectedAccount.isCurrent()) return
        if (failure instanceof AccountError && failure.status === 401) expire()
        else setError(storageErrorMessage(failure))
      })
    return () => {
      controller.abort()
      window.clearTimeout(timer.current)
    }
  }, [sessionSignal, expectedAccount, expire, retry])

  if (error)
    return (
      <div>
        <Text as="p" role="alert">
          Could not load storage. {error}
        </Text>
        <Button
          type="button"
          onClick={() => {
            setError("")
            setRetry(retry + 1)
          }}
        >
          Retry storage
        </Button>
      </div>
    )
  if (!settings)
    return (
      <Text as="p" role="status">
        Loading storage…
      </Text>
    )

  const active = settings.locations.find((item) => item.id === settings.active_id)
  const provider = choice?.provider ?? active?.provider ?? "postgres"
  const locations = settings.locations.filter((item) => item.provider === provider)
  const saved = choice ? locations.find((item) => item.id === choice.id) : active
  const rotate = choice?.rotate ?? false
  const cloudSelected = provider !== "postgres" && settings.cloud_enabled
  const blocked = provider !== "postgres" && !settings.cloud_enabled

  function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !canVerify || blocked || sessionSignal.aborted) return
    submitter.current = event.nativeEvent.submitter
    const test = submitter.current?.getAttribute("value") === "test"
    const body = storageInput(event.currentTarget, provider, saved, rotate)
    void mutate(
      async (signal, csrf) => {
        const options = { method: "POST" as const, body, csrf, signal, expectedAccount }
        if (test) {
          await accountRequest<void>(`${path}/test`, options)
          signal.throwIfAborted()
          checkAccount(expectedAccount)
          onNotice("Connection successful. No settings or credentials were saved.")
          return
        }
        const result = await accountRequest<Settings>(path, options)
        signal.throwIfAborted()
        checkAccount(expectedAccount)
        setSettings(result)
        setChoice(undefined)
        onNotice("Storage saved for new shares.")
      },
      test ? "Testing connection…" : "Saving storage…",
    )
  }

  return (
    <Card className="storage-card">
      <Heading id={id} as="h2" size="5">
        Storage
      </Heading>
      <Text as="p">
        Current storage for new shares:{" "}
        <strong>
          {active ? `${providers[active.provider]} · ${locationName(active)}` : "PostgreSQL"}
        </strong>
      </Text>
      <Text as="p" size="2">
        Existing shares stay where they are. Keep access to their buckets so old links continue to
        work.
      </Text>
      <form
        method="post"
        action="/v1/account/storage"
        aria-labelledby={id}
        onSubmit={submit}
        onChange={() => {
          window.clearTimeout(timer.current)
          setAnnouncement("")
          onEdit()
        }}
        onBlur={(event) => {
          const field = event.target
          if (!(field instanceof HTMLInputElement) || !field.matches(":user-invalid")) return
          window.clearTimeout(timer.current)
          timer.current = window.setTimeout(() => {
            if (field.isConnected && field.matches(":user-invalid"))
              setAnnouncement(`${field.labels?.[0]?.textContent}: ${field.validationMessage}`)
          }, 500)
        }}
      >
        <VisuallyHidden aria-live="polite">{announcement}</VisuallyHidden>
        <fieldset disabled={busy || !canVerify}>
          <legend>Storage for new shares</legend>
          <Flex gapX="4" wrap="wrap">
            {(["postgres", "s3", "r2"] as const).map((value) => (
              <div key={value} className="storage-option">
                <input
                  id={`${id}-${value}`}
                  name="provider"
                  type="radio"
                  value={value}
                  disabled={value !== "postgres" && !settings.cloud_enabled}
                  checked={provider === value}
                  onChange={() =>
                    setChoice({
                      provider: value,
                      id:
                        active?.provider === value
                          ? active.id
                          : settings.locations.find((item) => item.provider === value)?.id,
                    })
                  }
                />
                <label htmlFor={`${id}-${value}`}>{providers[value]}</label>
              </div>
            ))}
          </Flex>
          {!settings.cloud_enabled && (
            <Text as="p" size="2">
              Amazon S3 and Cloudflare R2 are unavailable. Ask the server administrator to{" "}
              {settings.locations.length ? "restore the original" : "configure an"} encryption key.
              {active && " To create new shares now, select PostgreSQL and save."}
            </Text>
          )}
          {cloudSelected && (
            <>
              {locations.length > 0 && (
                <div className="storage-field">
                  <label htmlFor={`${id}-location`}>Location</label>
                  <select
                    id={`${id}-location`}
                    name="location"
                    value={saved?.id ?? ""}
                    onChange={(event) => setChoice({ provider, id: event.target.value })}
                  >
                    {locations.map((item) => (
                      <option key={item.id} value={item.id}>
                        {locationName(item)}
                      </option>
                    ))}
                    <option value="">Add a bucket</option>
                  </select>
                </div>
              )}
              {saved && (
                <div>
                  <Text as="p" size="2">
                    {saved.bucket} · {saved.endpoint}
                  </Text>
                  <div className="storage-option">
                    <input
                      type="checkbox"
                      name="rotate"
                      id={`${id}-rotate`}
                      checked={rotate}
                      onChange={(event) =>
                        setChoice({ provider, id: saved.id, rotate: event.target.checked })
                      }
                    />
                    <label htmlFor={`${id}-rotate`}>Replace saved credentials</label>
                  </div>
                </div>
              )}
              {(!saved || rotate) && (
                <div key={`${provider}-${saved?.id}`} className="storage-fields">
                  {!saved && (
                    <>
                      <StorageField name="bucket" label="Bucket" />
                      {provider === "s3" ? (
                        <StorageField
                          name="region"
                          label="Region"
                          hint="Use the AWS region code, for example us-east-1."
                          pattern="[a-z]{2}(-[a-z]+){1,3}-[1-9][0-9]?"
                        />
                      ) : (
                        <StorageField
                          name="endpoint"
                          label="R2 endpoint"
                          type="url"
                          hint="Use https://<account-id>.r2.cloudflarestorage.com with your 32-digit hexadecimal account ID. Include .eu or .fedramp before .r2 if required."
                          pattern={String.raw`https://[a-fA-F0-9]{32}(\.(eu|fedramp))?\.r2\.cloudflarestorage\.com/?`}
                        />
                      )}
                    </>
                  )}
                  <StorageField name="access_key_id" type="password" label="Access key ID" />
                  <StorageField
                    name="secret_access_key"
                    type="password"
                    label="Secret access key"
                  />
                  <StorageField
                    name="session_token"
                    type="password"
                    label="Session token"
                    optional
                  />
                  <Text size="2">
                    Saving an existing location replaces its credentials for all shares there.
                  </Text>
                </div>
              )}
              <Text id={`${id}-check`} size="2">
                Test connection and Save each write, read and delete a test object in this private
                bucket. Test connection does not save credentials.
              </Text>
            </>
          )}
          <Flex gap="3" wrap="wrap">
            {cloudSelected && (
              <Button
                type="submit"
                name="action"
                value="test"
                variant="soft"
                aria-describedby={`${id}-check`}
              >
                Test connection
              </Button>
            )}
            <Button
              type="submit"
              name="action"
              value="save"
              disabled={blocked}
              aria-describedby={cloudSelected ? `${id}-check` : undefined}
            >
              Save
            </Button>
          </Flex>
        </fieldset>
      </form>
    </Card>
  )
}

function StorageField({
  name,
  label,
  type = "text",
  optional = false,
  hint,
  pattern,
}: {
  name: string
  label: string
  type?: "text" | "password" | "url"
  optional?: boolean
  hint?: string
  pattern?: string
}) {
  const id = useId()
  const [error, setError] = useState("")
  const description = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ")
  const validate = (field: HTMLInputElement) => {
    setError(
      field.validity.valid
        ? ""
        : field.validity.valueMissing
          ? `Enter the ${label.toLowerCase()}.`
          : `Enter a valid ${label.toLowerCase()} in the format above.`,
    )
  }
  return (
    <div className="storage-field">
      <label htmlFor={id}>
        {label}
        {optional ? " (optional)" : <span aria-hidden="true"> *</span>}
      </label>
      {hint && (
        <Text id={`${id}-hint`} size="2" color="gray">
          {hint}
        </Text>
      )}
      <input
        id={id}
        name={name}
        type={type}
        required={!optional}
        pattern={pattern}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        aria-invalid={!!error}
        aria-describedby={description || undefined}
        onInvalid={(event) => validate(event.currentTarget)}
        onBlur={(event) => {
          if (event.currentTarget.matches(":user-invalid")) validate(event.currentTarget)
        }}
        onInput={(event) => {
          if (error || event.currentTarget.matches(":user-invalid")) validate(event.currentTarget)
        }}
      />
      {error && (
        <Text size="2" className="account-error" id={`${id}-error`}>
          {error}
        </Text>
      )}
    </div>
  )
}
