import type { DiagramTheme } from "@narumitw/diagram-viewer"
import { CheckIcon } from "@radix-ui/react-icons"
import { Theme, type ThemeProps } from "@radix-ui/themes"
import { createContext, type ReactNode, useContext, useEffect, useId, useState } from "react"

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
  updateMode: (next: ThemeMode) => void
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

export function useThemeLabel() {
  const { mode } = useContext(ThemeControlContext)
  const appearance = useAppearance()
  if (mode === "system") return appearance === "dark" ? "System (Dark)" : "System (Light)"
  return themeOptions.find((option) => option.value === mode)?.label
}

export function ThemeControl({ descriptionId }: { descriptionId?: string }) {
  const { mode, updateMode } = useContext(ThemeControlContext)
  const group = useId()
  const selected = themeOptions.findIndex((option) => option.value === mode)
  return (
    <fieldset className="theme-control" aria-describedby={descriptionId}>
      <legend>
        Theme
        <span aria-hidden="true">
          {selected + 1} / {themeOptions.length}
        </span>
      </legend>
      <div className="theme-options">
        {themeOptions.map(({ value, label }) => (
          <label key={value} className="theme-option">
            <input
              type="radio"
              name={group}
              value={value}
              checked={value === mode}
              onChange={() => updateMode(value)}
            />
            <span aria-hidden="true" className="theme-swatch" data-swatch={value} />
            <span>{label}</span>
            <CheckIcon className="theme-check" aria-hidden="true" />
          </label>
        ))}
      </div>
    </fieldset>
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
  const updateMode = (next: ThemeMode) => {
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
