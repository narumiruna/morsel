import { startAuthentication } from "@simplewebauthn/browser"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { App } from "../App"
import { ThemeProvider } from "../theme"

vi.mock("@simplewebauthn/browser", () => ({
  browserSupportsWebAuthn: () => true,
  startAuthentication: vi.fn(async () => ({ id: "verified" })),
  WebAuthnAbortService: { cancelCeremony: vi.fn() },
}))

const path = "/v1/account/storage"
const s3 = {
  id: "10000000-0000-4000-8000-000000000001",
  provider: "s3",
  bucket: "private-docs",
  region: "us-east-1",
  endpoint: "https://s3.us-east-1.amazonaws.com",
}
const r2 = {
  id: "20000000-0000-4000-8000-000000000002",
  provider: "r2",
  bucket: "archive",
  region: "auto",
  endpoint: `https://${"ab".repeat(16)}.eu.r2.cloudflarestorage.com`,
}
const credentials = { access_key_id: "access-id", secret_access_key: "secret-key" }
const postgres = { cloud_enabled: true, active_id: null, locations: [] }
const testButton = () => screen.getByRole("button", { name: "Test connection" })
const save = () => screen.getByRole("button", { name: "Save" })
const radio = (name: string) => screen.getByRole("radio", { name })
const fill = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
function fillCredentials() {
  fill(/Access key ID/, credentials.access_key_id)
  fill(/Secret access key/, credentials.secret_access_key)
}

function show(settings: unknown = postgres) {
  const account = {
    account_id: "alpha",
    display_name: "Alpha",
    authenticated: true,
    setup_required: false,
    csrf_token: "first",
    verification_required: false,
  }
  const response = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "X-Morsel-Account-ID": account.account_id },
    })
  const storage = vi.fn(async (_url: string, _init?: RequestInit) => response(settings))
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = String(input)
    if (url === "/v1/account") return response(account)
    if (url === "/v1/auth/verify/begin") return response({ publicKey: {} })
    if (url === "/v1/auth/verify/finish") return response({})
    if (url === path || url === `${path}/test`) return storage(url, init)
    throw new Error(`Unexpected request ${url}`)
  })
  vi.stubGlobal("fetch", fetch)
  window.history.replaceState({}, "", "/manage/storage")
  render(
    <ThemeProvider>
      <App />
    </ThemeProvider>,
  )
  return { account, storage, fetch, response, user: userEvent.setup() }
}

beforeEach(() => vi.stubGlobal("BroadcastChannel", undefined))

describe("account storage", () => {
  it("keeps the current bucket visible without a server key and requires an explicit switch", async () => {
    const { user, storage, response } = show({
      cloud_enabled: false,
      active_id: s3.id,
      locations: [s3],
    })
    expect(await screen.findByText(/restore the original encryption key/)).toBeVisible()
    expect(radio("Amazon S3")).toBeChecked()
    expect(radio("Amazon S3")).toBeDisabled()
    expect(radio("Cloudflare R2")).toBeDisabled()
    expect(screen.queryByRole("button", { name: "Test connection" })).not.toBeInTheDocument()
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument()
    expect(save()).toBeDisabled()
    await user.click(radio("PostgreSQL"))
    expect(storage).toHaveBeenCalledTimes(1)
    storage.mockResolvedValueOnce(response({ ...postgres, cloud_enabled: false, locations: [s3] }))
    await user.click(save())
    await screen.findByText("Storage saved for new shares.")
    expect(JSON.parse(String(storage.mock.lastCall?.[1]?.body))).toEqual({ provider: "postgres" })
    expect(screen.getByText(/Current storage/)).toHaveTextContent("PostgreSQL")
  })

  it("checks S3 without changing the default, then saves with fresh authorization and discards credentials", async () => {
    const { account, storage, user, fetch, response } = show()
    expect(await screen.findByRole("radio", { name: "PostgreSQL" })).toBeChecked()
    await user.click(radio("Amazon S3"))
    expect(screen.queryByLabelText(/endpoint/)).not.toBeInTheDocument()
    fill(/Bucket/, s3.bucket)
    fill(/Region/, s3.region)
    fillCredentials()
    fill(/Session token/, "temporary")
    expect(storage).toHaveBeenCalledTimes(1)
    account.verification_required = true
    account.csrf_token = "fresh"
    storage.mockResolvedValueOnce(
      new Response(null, { status: 204, headers: { "X-Morsel-Account-ID": account.account_id } }),
    )
    await user.click(testButton())
    await screen.findByText(/Connection successful/)
    expect(screen.getByText(/Current storage/)).toHaveTextContent("PostgreSQL")
    expect(startAuthentication).toHaveBeenCalledOnce()
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "/v1/account",
      path,
      "/v1/account",
      "/v1/auth/verify/begin",
      "/v1/auth/verify/finish",
      `${path}/test`,
    ])
    account.verification_required = false
    storage.mockResolvedValueOnce(
      response({ cloud_enabled: true, active_id: s3.id, locations: [s3] }),
    )
    await user.click(save())
    await screen.findByText("Storage saved for new shares.")
    expect(storage).toHaveBeenCalledTimes(3)
    for (const [, init] of storage.mock.calls.slice(1)) {
      expect(init).toMatchObject({
        method: "POST",
        headers: { "X-CSRF-Token": "fresh" },
        credentials: "same-origin",
        cache: "no-store",
      })
      expect(JSON.parse(String(init?.body))).toEqual({
        provider: "s3",
        bucket: s3.bucket,
        region: s3.region,
        ...credentials,
        session_token: "temporary",
      })
    }
    expect(screen.getByText(/Current storage/)).toHaveTextContent(
      "Amazon S3 · private-docs · us-east-1",
    )
    expect(screen.queryByLabelText(/Secret access key/)).not.toBeInTheDocument()
    await user.click(screen.getByRole("checkbox", { name: "Replace saved credentials" }))
    for (const label of [/Access key ID/, /Secret access key/, /Session token/]) {
      const input = screen.getByLabelText(label)
      expect(input).toHaveAttribute("type", "password")
      expect(input).toHaveValue("")
    }
  })

  it("rotates only the chosen location, then switches to PostgreSQL and back using just its ID", async () => {
    const { user, storage, response } = show({
      cloud_enabled: true,
      active_id: s3.id,
      locations: [s3, r2],
    })
    expect(await screen.findByRole("radio", { name: "Amazon S3" })).toBeChecked()
    await user.click(radio("Cloudflare R2"))
    expect(screen.queryByLabelText(/Secret access key/)).not.toBeInTheDocument()
    await user.click(screen.getByRole("checkbox"))
    fillCredentials()
    expect(screen.queryByLabelText(/R2 endpoint/)).not.toBeInTheDocument()
    for (const [active_id, body] of [
      [r2.id, { provider: "r2", bucket: r2.bucket, endpoint: r2.endpoint, ...credentials }],
      [null, { provider: "postgres" }],
      [r2.id, { provider: "r2", id: r2.id }],
    ] as const) {
      await user.click(radio(active_id ? "Cloudflare R2" : "PostgreSQL"))
      storage.mockResolvedValueOnce(
        response({ cloud_enabled: true, active_id, locations: [s3, r2] }),
      )
      await user.click(save())
      await screen.findByText("Storage saved for new shares.")
      expect(JSON.parse(String(storage.mock.lastCall?.[1]?.body))).toEqual(body)
      expect(screen.getByText(/Current storage/)).toHaveTextContent(
        active_id ? r2.bucket : "PostgreSQL",
      )
    }
  })

  it.each([
    [400, "invalid_storage", "Check the bucket, location"],
    [400, "storage_check_failed", "Connection failed"],
    [503, "storage_unavailable", "Storage is unavailable"],
    [500, "unknown", "Could not confirm"],
  ] as const)("never renders provider messages on %s %s", async (status, code, expected) => {
    const { user, storage, response } = show({
      cloud_enabled: true,
      active_id: null,
      locations: [s3],
    })
    await user.click(await screen.findByRole("radio", { name: "Amazon S3" }))
    storage.mockResolvedValueOnce(response({ code, message: "private failure" }, status))
    await user.click(testButton())
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(expected))
    expect(screen.queryByText(/private failure/)).not.toBeInTheDocument()
    expect(storage).toHaveBeenCalledTimes(2)
    expect(screen.getByText(/Current storage/)).toHaveTextContent("PostgreSQL")
  })

  it("keeps a rotation tied to the selected bucket and clears it on a location change", async () => {
    const other = { ...s3, id: "30000000-0000-4000-8000-000000000003", bucket: "other-docs" }
    const { user, storage } = show({
      cloud_enabled: true,
      active_id: s3.id,
      locations: [other, s3],
    })
    const location = await screen.findByRole("combobox", { name: "Location" })
    expect(location).toHaveValue(s3.id)
    await user.click(screen.getByRole("checkbox"))
    fillCredentials()
    await user.selectOptions(location, other.id)
    expect(screen.queryByLabelText(/Secret access key/)).not.toBeInTheDocument()
    await user.selectOptions(location, "Add a bucket")
    expect(screen.getByLabelText(/Secret access key/)).toHaveValue("")
    expect(screen.getByLabelText(/Bucket/)).toHaveValue("")
    expect(storage).toHaveBeenCalledTimes(1)
  })

  it("does not send credentials if the session changed before submission", async () => {
    const { user, storage, account } = show()
    await user.click(await screen.findByRole("radio", { name: "Amazon S3" }))
    fill(/Bucket/, s3.bucket)
    fill(/Region/, s3.region)
    fillCredentials()
    account.account_id = "beta"
    account.display_name = "Beta"
    await user.click(testButton())
    await screen.findByText("Account: Beta")
    expect(await screen.findByRole("radio", { name: "PostgreSQL" })).toBeChecked()
    expect(storage.mock.calls.map(([, init]) => init?.method)).toEqual(["GET", "GET"])
  })

  it("clears drafts when changing providers and ignores pending results after switching accounts", async () => {
    const { user, storage, account, response } = show()
    await user.click(await screen.findByRole("radio", { name: "Amazon S3" }))
    fillCredentials()
    await user.click(radio("Cloudflare R2"))
    expect(screen.getByLabelText(/Secret access key/)).toHaveValue("")
    fill(/Bucket/, r2.bucket)
    fill(/R2 endpoint/, r2.endpoint)
    fillCredentials()
    let resolve!: (value: Response) => void
    const pending = new Promise<Response>((done) => {
      resolve = done
    })
    const previous = response({ cloud_enabled: true, active_id: r2.id, locations: [r2] })
    storage.mockReturnValueOnce(pending)
    await user.click(save())
    await waitFor(() => expect(storage).toHaveBeenCalledTimes(2))
    expect(testButton()).toBeDisabled()
    expect(save()).toBeDisabled()
    account.account_id = "beta"
    account.display_name = "Beta"
    fireEvent(window, new Event("focus"))
    await screen.findByText("Account: Beta")
    expect(await screen.findByRole("radio", { name: "PostgreSQL" })).toBeChecked()
    expect(storage.mock.calls[1]?.[1]?.signal?.aborted).toBe(true)
    await act(async () => resolve(previous))
    expect(screen.queryByText(/Storage saved/)).not.toBeInTheDocument()
    await user.click(radio("Cloudflare R2"))
    expect(screen.getByLabelText(/Secret access key/)).toHaveValue("")
    expect(screen.getByLabelText(/Bucket/)).toHaveValue("")
  })
})
