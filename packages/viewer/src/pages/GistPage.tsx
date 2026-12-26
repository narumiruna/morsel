import { Badge } from "@radix-ui/themes"
import { useEffect, useState } from "react"
import { type GistDocument, GistRequestError, getGist } from "../api"
import { AppShell } from "../components/AppHeader"
import { GistFilePicker } from "../components/GistFilePicker"
import { DocumentPage } from "./DocumentPage"
import { ErrorPage, LoadingPage, type StatusKind } from "./StatusPage"

// Keep the selection for the lifetime of this cached GitHub response, including trips to Settings.
const selections = new WeakMap<GistDocument[], number>()

function statusForError(error: unknown): StatusKind {
  if (!(error instanceof GistRequestError)) return "gist-unavailable"
  if (error.code === "not_found") return "gist-not-found"
  if (error.code === "content_too_large") return "gist-too-large"
  return "gist-unavailable"
}

export function GistPage({ id }: { id: string }) {
  const [state, setState] = useState<{ documents?: GistDocument[]; error?: unknown }>({})
  const [selectedIndex, setSelectedIndex] = useState(0)

  useEffect(() => {
    let active = true
    void getGist(id).then(
      (documents) => {
        if (active) {
          setSelectedIndex(selections.get(documents) ?? 0)
          setState({ documents })
        }
      },
      (error: unknown) => {
        if (active) setState({ error })
      },
    )
    return () => {
      active = false
    }
  }, [id])

  const { documents } = state
  const document = documents?.[selectedIndex] ?? documents?.[0]
  if (documents && document) {
    return (
      <DocumentPage
        content={document.content}
        filename={document.filename}
        sourceUrl={`https://gist.github.com/${id}`}
        badges={<Badge color="gray">GitHub Gist</Badge>}
        navigation={
          <GistFilePicker
            documents={documents}
            selectedIndex={selectedIndex}
            onSelect={(index) => {
              selections.set(documents, index)
              setSelectedIndex(index)
            }}
          />
        }
      />
    )
  }
  return (
    <AppShell>
      {state.error ? (
        <ErrorPage kind={statusForError(state.error)} />
      ) : state.documents ? (
        <ErrorPage kind="gist-not-found" />
      ) : (
        <LoadingPage subject="Gist" />
      )}
    </AppShell>
  )
}
