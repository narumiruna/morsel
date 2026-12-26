import { Badge } from "@radix-ui/themes"
import { useEffect, useState } from "react"
import { getShare, type Share, ShareRequestError } from "../api"
import { AppShell } from "../components/AppHeader"
import { DocumentPage } from "./DocumentPage"
import { ErrorPage, LoadingPage, type StatusKind } from "./StatusPage"

function statusForError(error: unknown): StatusKind {
  if (!(error instanceof ShareRequestError)) return "generic"
  if (error.code === "not_found") return "not-found"
  if (error.code === "expired" || error.code === "revoked" || error.code === "view_limit_exhausted")
    return error.code
  return "generic"
}

function ShareDocument({ share }: { share: Share }) {
  return (
    <DocumentPage
      content={share.content}
      format={share.format}
      filename={share.format === "html" ? "morsel.html" : "morsel.md"}
      badges={
        <>
          {share.format === "html" && (
            <Badge color="orange" highContrast>
              Interactive HTML
            </Badge>
          )}
          <Badge color="gray">View {share.view_count}</Badge>
          {share.views_remaining != null && (
            <Badge color="orange" highContrast>
              {share.views_remaining} remaining
            </Badge>
          )}
          {share.expires_at && (
            <Badge color="gray">Expires {new Date(share.expires_at).toLocaleString()}</Badge>
          )}
        </>
      }
    />
  )
}

export function SharePage({ token }: { token: string }) {
  const [state, setState] = useState<{ share?: Share; error?: unknown }>({})

  useEffect(() => {
    let active = true
    void getShare(token).then(
      (share) => {
        if (active) setState({ share })
      },
      (error: unknown) => {
        if (active) setState({ error })
      },
    )
    return () => {
      active = false
    }
  }, [token])

  if (state.share) return <ShareDocument share={state.share} />
  return (
    <AppShell>
      {state.error ? <ErrorPage kind={statusForError(state.error)} /> : <LoadingPage />}
    </AppShell>
  )
}
