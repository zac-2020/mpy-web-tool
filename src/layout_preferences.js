const KEY = "mpy-web-tool:layout-style"

export function readLayoutStyle(storage) {
  try {
    return (storage ?? globalThis.localStorage).getItem(KEY) === "2" ? "2" : "1"
  } catch {
    return "1"
  }
}

export function writeLayoutStyle(style, storage) {
  const value = style === "2" ? "2" : "1"
  try {
    const target = storage ?? globalThis.localStorage
    target.setItem(KEY, value)
  } catch {
    // The selected style still applies for this session when storage is blocked.
  }
  return value
}
