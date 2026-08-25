import assert from "node:assert/strict"
import test from "node:test"

const preferences = await import("../src/layout_preferences.js")

test("布局风格持久化并拒绝无效存储值", () => {
  const values = new Map()
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  }

  assert.equal(preferences.readLayoutStyle?.(storage), "1")

  preferences.writeLayoutStyle?.("2", storage)
  assert.equal(preferences.readLayoutStyle?.(storage), "2")

  values.set("mpy-web-tool:layout-style", "invalid")
  assert.equal(preferences.readLayoutStyle?.(storage), "1")

  const blockedStorage = {
    getItem: () => { throw new Error("blocked") },
    setItem: () => { throw new Error("blocked") },
  }
  assert.equal(preferences.readLayoutStyle?.(blockedStorage), "1")
  assert.equal(preferences.writeLayoutStyle?.("2", blockedStorage), "2")

})
