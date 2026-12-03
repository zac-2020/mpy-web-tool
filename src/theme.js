import { ref, watch } from "vue"

const DARK_MEDIA_QUERY = "(prefers-color-scheme: dark)"

export const THEME_MODES = Object.freeze(["auto", "light", "dark"])

export const THEME_META_COLORS = Object.freeze({
  dark: "#08101b",
  light: "#ffffff",
})

export const TERMINAL_THEMES = Object.freeze({
  dark: Object.freeze({
    background: "#09101c",
    foreground: "#dbeafe",
    cursor: "#22d3ee",
    selectionBackground: "#164e63",
    black: "#0f172a",
    red: "#f87171",
    green: "#4ade80",
    yellow: "#facc15",
    blue: "#60a5fa",
    magenta: "#c084fc",
    cyan: "#22d3ee",
    white: "#e2e8f0",
    brightBlack: "#64748b",
  }),
  light: Object.freeze({
    background: "#ffffff",
    foreground: "#0f172a",
    cursor: "#0891b2",
    selectionBackground: "#bae6fd",
    black: "#0f172a",
    red: "#dc2626",
    green: "#15803d",
    yellow: "#a16207",
    blue: "#1d4ed8",
    magenta: "#7e22ce",
    cyan: "#0e7490",
    white: "#f8fafc",
    brightBlack: "#64748b",
  }),
})

export const resolvedTheme = ref("dark")

export function resolveTheme(themeMode, prefersDark) {
  if (themeMode === "light") return "light"
  if (themeMode === "dark") return "dark"
  return prefersDark ? "dark" : "light"
}

export function nextThemeMode(current) {
  const index = THEME_MODES.indexOf(current)
  return THEME_MODES[(index + 1) % THEME_MODES.length]
}

export function applyThemeToDocument(theme, doc = globalThis.document) {
  if (!doc?.documentElement) return
  const isDark = theme === "dark"
  doc.documentElement.classList.toggle("dark", isDark)
  doc.documentElement.dataset.theme = theme
  if (doc.documentElement.style) {
    doc.documentElement.style.colorScheme = theme
  }
  const meta = doc.querySelector?.('meta[name="theme-color"]')
  if (meta) {
    meta.setAttribute("content", THEME_META_COLORS[theme] || THEME_META_COLORS.dark)
  }
}

export function initThemeController(preferences, {
  win = globalThis.window,
  doc = globalThis.document,
} = {}) {
  const mediaQuery = win?.matchMedia?.(DARK_MEDIA_QUERY) ?? null

  const sync = () => {
    const prefersDark = Boolean(mediaQuery?.matches)
    const next = resolveTheme(preferences.themeMode, prefersDark)
    resolvedTheme.value = next
    applyThemeToDocument(next, doc)
    return next
  }

  sync()

  const handleMediaChange = () => {
    if (preferences.themeMode === "auto") sync()
  }

  if (mediaQuery) {
    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", handleMediaChange)
    } else if (typeof mediaQuery.addListener === "function") {
      mediaQuery.addListener(handleMediaChange)
    }
  }

  const stopWatch = watch(() => preferences.themeMode, sync)

  return () => {
    stopWatch()
    if (mediaQuery) {
      if (typeof mediaQuery.removeEventListener === "function") {
        mediaQuery.removeEventListener("change", handleMediaChange)
      } else if (typeof mediaQuery.removeListener === "function") {
        mediaQuery.removeListener(handleMediaChange)
      }
    }
  }
}
