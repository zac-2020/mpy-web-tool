import assert from "node:assert/strict"
import test from "node:test"
import { DEFAULT_PREFERENCES, normalizePreferences, readPreferences, savePreference } from "../src/preferences.js"

test("本地偏好会校验范围、保存有效值并忽略损坏数据", () => {
  assert.equal(DEFAULT_PREFERENCES.themeMode, "auto")
  assert.equal(normalizePreferences({ themeMode: "light" }).themeMode, "light")
  assert.equal(normalizePreferences({ themeMode: "sepia" }).themeMode, "auto")

  assert.deepEqual(normalizePreferences({
    terminalHeight: 80,
    terminalFontSize: 16,
    baudRate: 12345,
    notificationPosition: "top-left",
    deviceEntryEnabled: true,
    deviceEntryName: "launch",
  }), {
    ...DEFAULT_PREFERENCES,
    terminalFontSize: 16,
    notificationPosition: "top-left",
    deviceEntryEnabled: true,
    deviceEntryName: "launch",
  })

  assert.equal(normalizePreferences({ deviceEntryName: "start()" }).deviceEntryName, "start")

  const values = new Map()
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  }
  savePreference("terminalHeight", 44, storage)
  savePreference("deviceEntryEnabled", true, storage)
  savePreference("deviceEntryName", "launch", storage)
  assert.deepEqual(readPreferences(storage), {
    ...DEFAULT_PREFERENCES,
    terminalHeight: 44,
    deviceEntryEnabled: true,
    deviceEntryName: "launch",
  })

  storage.setItem("mpy-web-tool:preferences", "{broken")
  assert.deepEqual(readPreferences(storage), DEFAULT_PREFERENCES)
})
