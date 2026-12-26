import { Card, Heading, Text } from "@radix-ui/themes"
import type { ReactNode } from "react"
import { SettingsNavigation } from "../components/SettingsNavigation"
import { ThemeControl } from "../theme"
import { ThemePreview } from "./ThemePreview"
import "../styles/settings.css"

export function SettingsPage({
  isAdmin = false,
  children,
}: {
  isAdmin?: boolean
  children?: ReactNode
}) {
  return (
    <section className="settings-page" aria-labelledby="settings-heading">
      <Heading as="h1" size="7" id="settings-heading">
        Settings
      </Heading>
      <SettingsNavigation section="preferences" isAdmin={isAdmin} />
      {children}
      <Card className="settings-card">
        <ThemeControl descriptionId="theme-description" />
        <ThemePreview />
      </Card>
      <Text as="p" size="2" color="gray" id="theme-description">
        System follows your device’s light or dark mode without changing your theme. Changes apply
        immediately and are saved only in this browser.
      </Text>
    </section>
  )
}
