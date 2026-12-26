import { Card, Heading, Text } from "@radix-ui/themes"
import type { ReactNode } from "react"
import { SettingsNavigation } from "../components/SettingsNavigation"
import { ThemeControl } from "../theme"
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
      <Text as="p" color="gray">
        Changes are saved automatically in this browser. No account is needed.
      </Text>
      <Card className="settings-card">
        <Heading as="h2" size="4">
          Themes
        </Heading>
        <Text as="p" size="2" color="gray" id="theme-description">
          Modern minimal is the default. System follows your device's light or dark mode. Unless the
          author specifies a style, Mermaid diagrams use Hand-drawn in Soft reading and Classic in
          other themes.
        </Text>
        <ThemeControl descriptionId="theme-description" />
      </Card>
      <Text as="p" size="2" color="gray">
        Preferences apply to this browser and site only. They do not sync across devices.
      </Text>
    </section>
  )
}
