import type { DiagramTheme } from "@narumitw/diagram-viewer"
import { Select, Theme, type ThemeProps } from "@radix-ui/themes"
import { createContext, type ReactNode, useContext, useEffect, useState } from "react"

export type Appearance = "light" | "dark"

const diagramThemes = [
  { value: "minimal", label: "Modern minimal" },
  { value: "drafting", label: "Architectural drafting" },
  { value: "gallery", label: "Modern gallery" },
  { value: "reading", label: "Soft reading" },
] as const satisfies readonly { value: DiagramTheme; label: string }[]

const themeOptions = [
  ...diagramThemes,
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "sepia", label: "Sepia" },
  { value: "sage", label: "Sage" },
  { value: "dark", label: "Dark" },
  { value: "midnight", label: "Midnight" },
] as const

export type ThemeMode = (typeof themeOptions)[number]["value"]
export type FixedThemeMode = Exclude<ThemeMode, "system">
type ThemePreset = {
  appearance: Appearance
  accentColor: NonNullable<ThemeProps["accentColor"]>
  grayColor: NonNullable<ThemeProps["grayColor"]>
  radius?: ThemeProps["radius"]
}

const themePresets: Record<FixedThemeMode, ThemePreset> = {
  minimal: { appearance: "light", accentColor: "blue", grayColor: "slate" },
  drafting: { appearance: "light", accentColor: "blue", grayColor: "slate", radius: "none" },
  gallery: { appearance: "light", accentColor: "bronze", grayColor: "sand", radius: "small" },
  reading: { appearance: "light", accentColor: "jade", grayColor: "sage", radius: "large" },
  light: { appearance: "light", accentColor: "orange", grayColor: "sand" },
  sepia: { appearance: "light", accentColor: "amber", grayColor: "sand" },
  sage: { appearance: "light", accentColor: "jade", grayColor: "sage" },
  dark: { appearance: "dark", accentColor: "orange", grayColor: "sand" },
  midnight: { appearance: "dark", accentColor: "cyan", grayColor: "slate" },
}

const defaultMode: ThemeMode = "minimal"
const storageKey = "morsel-theme"
const AppearanceContext = createContext<Appearance>("light")
const ThemeControlContext = createContext<{
  mode: ThemeMode
  updateMode: (next: string) => void
}>({ mode: defaultMode, updateMode: () => {} })

export function useAppearance(): Appearance {
  return useContext(AppearanceContext)
}

export function useDiagramTheme(): FixedThemeMode {
  const { mode } = useContext(ThemeControlContext)
  const appearance = useAppearance()
  return mode === "system" ? appearance : mode
}

export function diagramThemeFor(mode: ThemeMode) {
  return diagramThemes.find((theme) => theme.value === mode)?.value
}

function isThemeMode(value: string | null): value is ThemeMode {
  return themeOptions.some((option) => option.value === value)
}

function initialMode(): ThemeMode {
  try {
    const stored = localStorage.getItem(storageKey)
    return isThemeMode(stored) ? stored : defaultMode
  } catch {
    return defaultMode
  }
}

export function ThemeControl({ descriptionId }: { descriptionId?: string }) {
  const { mode, updateMode } = useContext(ThemeControlContext)
  return (
    <div className="settings-control">
      <span>Theme</span>
      <Select.Root value={mode} onValueChange={updateMode}>
        <Select.Trigger aria-label="Theme" aria-describedby={descriptionId} />
        <Select.Content>
          {themeOptions.map((option) => (
            <Select.Item key={option.value} value={option.value}>
              {option.label}
            </Select.Item>
          ))}
        </Select.Content>
      </Select.Root>
    </div>
  )
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>(initialMode)
  const [media] = useState(() => window.matchMedia("(prefers-color-scheme: dark)"))
  const [systemDark, setSystemDark] = useState(media.matches)

  useEffect(() => {
    const update = (event: MediaQueryListEvent) => setSystemDark(event.matches)
    media.addEventListener("change", update)
    return () => media.removeEventListener("change", update)
  }, [media])

  const palette = themePresets[mode === "system" ? (systemDark ? "dark" : "light") : mode]
  const { appearance } = palette
  const updateMode = (next: string) => {
    if (!isThemeMode(next)) return
    try {
      localStorage.setItem(storageKey, next)
    } catch {
      // Theme persistence is optional when storage is unavailable.
    }
    setMode(next)
  }

  return (
    <AppearanceContext.Provider value={appearance}>
      <Theme
        appearance={appearance}
        accentColor={palette.accentColor}
        grayColor={palette.grayColor}
        radius={palette.radius ?? "medium"}
        className="morsel-theme"
        data-theme-mode={mode}
        data-diagram-theme={diagramThemeFor(mode)}
        data-appearance={appearance}
      >
        <ThemeControlContext.Provider value={{ mode, updateMode }}>
          {children}
        </ThemeControlContext.Provider>
      </Theme>
    </AppearanceContext.Provider>
  )
}
