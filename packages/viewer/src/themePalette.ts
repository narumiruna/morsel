import type { DiagramTheme } from "@narumitw/diagram-viewer"

export type Appearance = "light" | "dark"
export type ReaderTheme = keyof typeof palettes

type Palette = {
  paper: string
  ink: string
  muted: string
  border: string
  surface: string
  link: string
  solid: string
  line: string
}

// The reader, portaled controls and exported diagrams need the same resolved colors.
export const palettes = {
  minimal: {
    light: {
      paper: "#ffffff",
      ink: "#1b222d",
      muted: "#596576",
      border: "#dfe4eb",
      surface: "#f6f8fb",
      link: "#2855d9",
      solid: "#283442",
      line: "#566677",
    },
    dark: {
      paper: "#161b22",
      ink: "#e8eef6",
      muted: "#b3bfce",
      border: "#3f4d60",
      surface: "#222b36",
      link: "#98bcff",
      solid: "#d6e2ef",
      line: "#a4b5c9",
    },
  },
  drafting: {
    light: {
      paper: "#fcfdff",
      ink: "#1c4367",
      muted: "#45617c",
      border: "#adc0cf",
      surface: "#eaf3fb",
      link: "#075fba",
      solid: "#105894",
      line: "#245b8b",
    },
    dark: {
      paper: "#101e2f",
      ink: "#d4e9ff",
      muted: "#a2c4e4",
      border: "#385774",
      surface: "#19324d",
      link: "#86c6ff",
      solid: "#97cfff",
      line: "#84b6de",
    },
  },
  gallery: {
    light: {
      paper: "#fcfaf5",
      ink: "#352f2a",
      muted: "#716254",
      border: "#dcd5c9",
      surface: "#f4eee3",
      link: "#943d20",
      solid: "#994527",
      line: "#855134",
    },
    dark: {
      paper: "#211b18",
      ink: "#f6eade",
      muted: "#cbb8a7",
      border: "#5a4438",
      surface: "#342924",
      link: "#f2ad85",
      solid: "#e7a07b",
      line: "#cbb098",
    },
  },
  reading: {
    light: {
      paper: "#f6f9f4",
      ink: "#254338",
      muted: "#4c695c",
      border: "#cadbd0",
      surface: "#e4f0e6",
      link: "#276448",
      solid: "#286149",
      line: "#46735e",
    },
    dark: {
      paper: "#14241e",
      ink: "#deeee6",
      muted: "#b0cbbc",
      border: "#3e5b4c",
      surface: "#20382e",
      link: "#98dcb2",
      solid: "#92d6ae",
      line: "#94c7a8",
    },
  },
} satisfies Partial<Record<DiagramTheme, Record<Appearance, Palette>>>
