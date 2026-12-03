import { reactive } from "vue"

const KEY = "mpy-web-tool:preferences"

export const DEFAULT_PREFERENCES = Object.freeze({
  themeMode: "auto",
  terminalExpanded: true,
  terminalHeight: 36,
  terminalFontSize: 14,
  terminalAutoScroll: true,
  transportType: "serial",
  baudRate: 115200,
  setControlSignals: true,
  deviceEntryEnabled: false,
  deviceEntryName: "start",
  firmwareBaudRate: 460800,
  firmwareEraseAll: true,
  firmwareCompress: true,
  flashMode: "keep",
  flashFrequency: "keep",
  flashSize: "keep",
  notificationDuration: 4,
  notificationPosition: "bottom-right",
  confirmTextRequired: false,
})

const choices = {
  themeMode: ["auto", "light", "dark"],
  transportType: ["serial", "webrepl"],
  baudRate: [9600, 115200, 460800],
  firmwareBaudRate: [115200, 460800, 921600],
  flashMode: ["keep", "dio", "qio", "dout", "qout"],
  flashFrequency: ["keep", "80m", "60m", "48m", "40m", "30m", "26m", "20m"],
  flashSize: ["keep", "detect", "2MB", "4MB", "8MB", "16MB", "32MB"],
  notificationPosition: ["top-right", "top-left", "bottom-right", "bottom-left"],
}

function numberInRange(value, fallback, min, max) {
  return Number.isFinite(value) && value >= min && value <= max ? value : fallback
}

export function normalizePreferences(value = {}) {
  const next = { ...DEFAULT_PREFERENCES }
  for (const [key, allowed] of Object.entries(choices)) {
    if (allowed.includes(value[key])) next[key] = value[key]
  }
  for (const key of ["terminalExpanded", "terminalAutoScroll", "setControlSignals", "deviceEntryEnabled", "firmwareEraseAll", "firmwareCompress", "confirmTextRequired"]) {
    if (typeof value[key] === "boolean") next[key] = value[key]
  }
  if (typeof value.deviceEntryName === "string" && value.deviceEntryName.length <= 64 && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value.deviceEntryName)) {
    next.deviceEntryName = value.deviceEntryName
  }
  next.terminalHeight = numberInRange(value.terminalHeight, next.terminalHeight, 20, 70)
  next.terminalFontSize = numberInRange(value.terminalFontSize, next.terminalFontSize, 10, 22)
  next.notificationDuration = numberInRange(value.notificationDuration, next.notificationDuration, 1, 10)
  return next
}

export function readPreferences(storage) {
  try {
    const target = storage ?? globalThis.window?.localStorage
    if (!target) return { ...DEFAULT_PREFERENCES }
    const raw = target.getItem(KEY)
    return normalizePreferences(raw ? JSON.parse(raw) : {})
  } catch {
    return { ...DEFAULT_PREFERENCES }
  }
}

export const preferences = reactive(readPreferences())

export function savePreference(key, value, storage) {
  const next = normalizePreferences({ ...preferences, [key]: value })
  Object.assign(preferences, next)
  try {
    const target = storage ?? globalThis.window?.localStorage
    if (!target) return next[key]
    target.setItem(KEY, JSON.stringify(next))
  } catch {
    // Preferences still apply for this session when storage is blocked.
  }
  return next[key]
}
