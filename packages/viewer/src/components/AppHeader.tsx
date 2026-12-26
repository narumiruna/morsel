import { DropdownMenu } from "@radix-ui/themes"
import type { ReactNode } from "react"
import "../styles/shell.css"

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <>
      <AppHeader />
      <main className="app-shell">{children}</main>
    </>
  )
}

export function AppHeader({
  authenticated = false,
  busy = false,
  onLogout,
  displayName,
  activeSection,
  children,
}: {
  children?: ReactNode
  activeSection?: "shares" | "settings"
  displayName?: string
  authenticated?: boolean
  busy?: boolean
  onLogout?: () => void
}) {
  return (
    <header
      className={children ? "app-header document-header" : "app-header"}
      id={children ? "document-title" : undefined}
    >
      <a className="app-brand" href="/" aria-label="Morsel home">
        <svg width="24" height="24" viewBox="0 0 32 32" aria-hidden="true">
          <path fill="currentColor" d="M2 7 10 3v21l-8 4zm10-4 8 5v21l-8-5zM22 8l8-5v21l-8 5z" />
        </svg>
        Morsel
      </a>
      <nav aria-label="Main navigation">
        <a href="/manage/shares" aria-current={activeSection === "shares" ? "page" : undefined}>
          Shares
        </a>
        <a href="/settings" aria-current={activeSection === "settings" ? "page" : undefined}>
          Settings
        </a>
      </nav>
      {children}
      {authenticated && (
        <div className="app-header-controls">
          <DropdownMenu.Root>
            <DropdownMenu.Trigger>
              <button type="button" className="account-menu-trigger" aria-label="Account">
                Account
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content>
              {displayName && <DropdownMenu.Label>{displayName}</DropdownMenu.Label>}
              <DropdownMenu.Item asChild>
                <a href="/account">Account security</a>
              </DropdownMenu.Item>
              <DropdownMenu.Separator />
              <DropdownMenu.Item disabled={busy} onSelect={onLogout}>
                Log out
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        </div>
      )}
    </header>
  )
}
