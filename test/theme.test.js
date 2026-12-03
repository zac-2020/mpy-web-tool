import assert from "node:assert/strict"
import test from "node:test"
import { nextTick, reactive } from "vue"
import {
  THEME_META_COLORS,
  applyThemeToDocument,
  initThemeController,
  nextThemeMode,
  resolveTheme,
  resolvedTheme,
} from "../src/theme.js"

function createMockDocument() {
  const classes = new Set()
  const metaAttrs = new Map()
  return {
    classes,
    metaAttrs,
    documentElement: {
      dataset: {},
      style: {},
      classList: {
        toggle(name, force) {
          if (force) classes.add(name)
          else classes.delete(name)
        },
      },
    },
    querySelector(selector) {
      if (selector === 'meta[name="theme-color"]') {
        return {
          setAttribute(key, value) {
            metaAttrs.set(key, value)
          },
        }
      }
      return null
    },
  }
}

test("resolveTheme 与 nextThemeMode 正确解析自动、浅色和深色主题", () => {
  assert.equal(resolveTheme("auto", true), "dark")
  assert.equal(resolveTheme("auto", false), "light")
  assert.equal(resolveTheme("light", true), "light")
  assert.equal(resolveTheme("dark", false), "dark")

  assert.equal(nextThemeMode("auto"), "light")
  assert.equal(nextThemeMode("light"), "dark")
  assert.equal(nextThemeMode("dark"), "auto")
})

test("applyThemeToDocument 同步 html.dark 类、colorScheme 与 theme-color", () => {
  const doc = createMockDocument()

  applyThemeToDocument("dark", doc)
  assert.equal(doc.classes.has("dark"), true)
  assert.equal(doc.documentElement.dataset.theme, "dark")
  assert.equal(doc.documentElement.style.colorScheme, "dark")
  assert.equal(doc.metaAttrs.get("content"), THEME_META_COLORS.dark)

  applyThemeToDocument("light", doc)
  assert.equal(doc.classes.has("dark"), false)
  assert.equal(doc.documentElement.dataset.theme, "light")
  assert.equal(doc.documentElement.style.colorScheme, "light")
  assert.equal(doc.metaAttrs.get("content"), THEME_META_COLORS.light)
})

test("initThemeController 默认跟随系统并响应系统主题和偏好变化", async () => {
  const doc = createMockDocument()
  let listener = null
  const mediaQuery = {
    matches: false,
    addEventListener(type, fn) {
      if (type === "change") listener = fn
    },
    removeEventListener(type, fn) {
      if (type === "change" && listener === fn) listener = null
    },
  }
  const prefs = reactive({ themeMode: "auto" })
  const stop = initThemeController(prefs, {
    win: { matchMedia: () => mediaQuery },
    doc,
  })

  try {
    assert.equal(resolvedTheme.value, "light")
    assert.equal(doc.classes.has("dark"), false)

    // 系统切换为深色时，auto 模式自动同步
    mediaQuery.matches = true
    listener?.()
    assert.equal(resolvedTheme.value, "dark")
    assert.equal(doc.classes.has("dark"), true)

    // 手动固定为浅色后，不再受系统变化影响
    prefs.themeMode = "light"
    await nextTick()
    assert.equal(resolvedTheme.value, "light")
    assert.equal(doc.classes.has("dark"), false)

    mediaQuery.matches = false
    listener?.()
    assert.equal(resolvedTheme.value, "light")

    // 切回自动后立即跟随当前系统（浅色）
    prefs.themeMode = "auto"
    await nextTick()
    assert.equal(resolvedTheme.value, "light")
  } finally {
    stop()
    assert.equal(listener, null)
  }
})
