import { CheckIcon } from "@radix-ui/react-icons"
import { Theme, type ThemeProps } from "@radix-ui/themes"
import { createContext, type ReactNode, useContext, useEffect, useId, useState } from "react"
import { type Appearance, palettes, type ReaderTheme } from "./themePalette"

const modes = { system: "System", light: "Light", dark: "Dark" } as const
const themes = {
  minimal: {
    label: "Minimal",
    detail: "Sans · Clean",
    accentColor: "blue",
    grayColor: "slate",
    radius: "medium",
  },
  drafting: {
    label: "Drafting",
    detail: "Mono · Angular",
    accentColor: "blue",
    grayColor: "slate",
    radius: "none",
  },
  gallery: {
    label: "Gallery",
    detail: "Serif · Warm",
    accentColor: "bronze",
    grayColor: "sand",
    radius: "small",
  },
  reading: {
    label: "Reading",
    detail: "Sans · Airy",
    accentColor: "jade",
    grayColor: "sage",
    radius: "large",
  },
} as const satisfies Record<
  ReaderTheme,
  Pick<ThemeProps, "accentColor" | "grayColor" | "radius"> & { label: string; detail: string }
>

const themeIds = Object.keys(themes) as ReaderTheme[]
const modeIds = Object.keys(modes) as Mode[]
type Mode = keyof typeof modes
type Preference = { theme: ReaderTheme; mode: Mode }
const defaultPreference: Preference = { theme: "minimal", mode: "system" }
const storageKey = "morsel-theme"

function readPreference(): Preference {
  try {
    const stored = localStorage.getItem(storageKey)
    if (!stored) return defaultPreference
    // Readers who explicitly chose a light-only theme keep it, even on a dark device.
    const theme = themeIds.find((id) => id === stored)
    if (theme) return { theme, mode: "light" }
    const mode = modeIds.find((id) => id === stored)
    if (mode) return { theme: "minimal", mode }
    if (stored === "sepia") return { theme: "gallery", mode: "light" }
    if (stored === "sage") return { theme: "reading", mode: "light" }
    if (stored === "midnight") return { theme: "drafting", mode: "dark" }

    const saved = JSON.parse(stored)
    if (themeIds.includes(saved?.theme) && modeIds.includes(saved.mode)) {
      return { theme: saved.theme, mode: saved.mode }
    }
  } catch {
    // Storage may be unavailable or contain invalid JSON.
  }
  return defaultPreference
}

const ThemeContext = createContext<
  Preference & {
    appearance: Appearance
    update: (next: Preference) => void
  }
>({ ...defaultPreference, appearance: "light", update: () => {} })

export function useAppearance() {
  return useContext(ThemeContext).appearance
}

export function useDiagramTheme() {
  return useContext(ThemeContext).theme
}

export function useThemeLabel() {
  const { theme, appearance } = useContext(ThemeContext)
  return `${themes[theme].label} · ${modes[appearance]}`
}

export function ThemeControl({ descriptionId }: { descriptionId?: string }) {
  const { theme, mode, appearance, update } = useContext(ThemeContext)
  const group = useId()
  const statusId = useId()
  return (
    <div className="appearance-controls">
      <fieldset className="theme-control" aria-describedby={descriptionId}>
        <legend>
          Mode
          <span aria-hidden="true" id={statusId}>
            {mode === "system" ? "Now" : "Fixed"}: {modes[appearance]}
          </span>
        </legend>
        <div className="mode-options">
          {modeIds.map((id) => (
            <label className="mode-option" key={id}>
              <input
                type="radio"
                name={`${group}-mode`}
                value={id}
                checked={mode === id}
                aria-describedby={id === mode ? statusId : undefined}
                onChange={() => update({ theme, mode: id })}
              />
              {modes[id]}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="theme-control" aria-describedby={descriptionId}>
        <legend>
          Theme
          <span aria-hidden="true">
            {themeIds.indexOf(theme) + 1} / {themeIds.length}
          </span>
        </legend>
        <div className="theme-options">
          {themeIds.map((id) => {
            const { label, detail } = themes[id]
            const colors = palettes[id][appearance]
            return (
              <label key={id} className="theme-option">
                <input
                  type="radio"
                  name={`${group}-theme`}
                  value={id}
                  checked={theme === id}
                  aria-label={label}
                  aria-describedby={`${group}-${id}`}
                  onChange={() => update({ theme: id, mode })}
                />
                <span
                  aria-hidden="true"
                  className="theme-swatch"
                  data-swatch={id}
                  style={{
                    background: colors.paper,
                    color: colors.ink,
                    borderColor: colors.line,
                    borderInlineStartColor: colors.link,
                  }}
                >
                  Aa
                </span>
                <span>
                  {label}
                  <small id={`${group}-${id}`}>{detail}</small>
                </span>
                <CheckIcon className="theme-check" aria-hidden="true" />
              </label>
            )
          })}
        </div>
      </fieldset>
    </div>
  )
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState(readPreference)
  const [media] = useState(() => window.matchMedia("(prefers-color-scheme: dark)"))
  const [systemDark, setSystemDark] = useState(media.matches)

  useEffect(() => {
    const update = (event: MediaQueryListEvent) => setSystemDark(event.matches)
    const sync = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) setPreference(readPreference())
    }
    media.addEventListener("change", update)
    window.addEventListener("storage", sync)
    return () => {
      media.removeEventListener("change", update)
      window.removeEventListener("storage", sync)
    }
  }, [media])

  function update(next: Preference) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
    } catch {
      // Theme persistence is optional when storage is unavailable.
    }
    setPreference(next)
  }

  const { theme, mode } = preference
  const appearance = mode === "system" ? (systemDark ? "dark" : "light") : mode
  const { accentColor, grayColor, radius } = themes[theme]
  const colors = palettes[theme][appearance]
  return (
    <ThemeContext.Provider value={{ ...preference, appearance, update }}>
      <meta name="theme-color" content={colors.paper} />
      {/* Radix portals and tooltips can be outside the main theme root. */}
      <style>{`body:has(.morsel-theme) :is(.radix-themes, .tooltip) {
        --color-background: ${colors.paper};
        --gray-12: ${colors.ink};
        --gray-11: ${colors.muted};
        --gray-a5: ${colors.border};
        --theme-code-background: ${colors.surface};
        --accent-11: ${colors.link};
        --accent-9: ${colors.solid};
        --accent-contrast: ${colors.paper};
      }`}</style>
      <Theme
        appearance={appearance}
        accentColor={accentColor}
        grayColor={grayColor}
        radius={radius}
        className="morsel-theme"
        data-theme-mode={mode}
        data-diagram-theme={theme}
        data-appearance={appearance}
      >
        {children}
      </Theme>
    </ThemeContext.Provider>
  )
}
