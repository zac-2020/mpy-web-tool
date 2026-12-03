<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from "vue"
import { Terminal } from "@xterm/xterm"
import { FitAddon } from "@xterm/addon-fit"
import { TERMINAL_THEMES } from "../theme.js"

const props = defineProps({
  fontSize: { type: Number, default: 14 },
  autoScroll: { type: Boolean, default: true },
  theme: { type: String, default: "dark" },
})

const emit = defineEmits(["input"])
const container = ref(null)
let terminal
let fitAddon
let resizeObserver
let copyTarget

function clearCopiedSelection() {
  terminal?.clearSelection()
}

function writeOutput(data) {
  terminal?.write(data, () => {
    if (props.autoScroll) terminal.scrollToBottom()
  })
}

onMounted(() => {
  terminal = new Terminal({
    cursorBlink: true,
    scrollback: 5000,
    convertEol: false,
    fontFamily: "JetBrains Mono, Cascadia Code, Consolas, monospace",
    fontSize: props.fontSize,
    theme: { ...(TERMINAL_THEMES[props.theme] || TERMINAL_THEMES.dark) },
  })
  fitAddon = new FitAddon()
  terminal.loadAddon(fitAddon)
  terminal.open(container.value)
  copyTarget = container.value
  copyTarget.addEventListener("copy", clearCopiedSelection)
  terminal.attachCustomKeyEventHandler((event) => {
    if (event.type !== "keydown" || event.code !== "KeyC") return true

    // macOS 使用 Command+C 复制；Windows/Linux 有选区时 Ctrl+C 复制，
    // 无选区时仍交给 xterm 发送 \x03，以中断设备当前程序。
    if (event.metaKey) return false
    if (!event.ctrlKey) return true
    if (event.shiftKey || terminal.hasSelection()) return false
    return true
  })
  terminal.onData((data) => emit("input", data))
  resizeObserver = new ResizeObserver(() => fitAddon.fit())
  resizeObserver.observe(container.value)
  fitAddon.fit()
  writeOutput("\x1b[36mMicroPython 网页工具已就绪，连接设备后可直接使用 REPL。\x1b[0m\r\n")
})

watch(() => props.fontSize, (fontSize) => {
  if (!terminal) return
  terminal.options.fontSize = fontSize
  fitAddon?.fit()
})

watch(() => props.theme, (theme) => {
  if (!terminal) return
  terminal.options.theme = { ...(TERMINAL_THEMES[theme] || TERMINAL_THEMES.dark) }
})

onBeforeUnmount(() => {
  copyTarget?.removeEventListener("copy", clearCopiedSelection)
  resizeObserver?.disconnect()
  terminal?.dispose()
})

defineExpose({
  write(bytes) {
    writeOutput(bytes)
  },
  clear() {
    terminal?.clear()
  },
  focus() {
    terminal?.focus()
  },
  scrollToBottom() {
    fitAddon?.fit()
    terminal?.scrollToBottom()
    terminal?.focus()
  },
  writeNotice(activity) {
    if (!terminal) return
    const time = activity.timestamp instanceof Date
      ? activity.timestamp.toLocaleTimeString([], { hour12: false })
      : new Date().toLocaleTimeString([], { hour12: false })
    const label = activity.label || "系统"
    if (activity.type === "output") {
      const content = String(activity.content || "").replace(/\r?\n/g, "\r\n")
      writeOutput(`\r\n\x1b[90m[${label}]\x1b[0m ${content}`)
      return
    }
    if (activity.type === "command") {
      const content = String(activity.content || "").replace(/\r?\n/g, "\r\n")
      writeOutput(`\r\n\x1b[90m${time}\x1b[0m \x1b[36m[${label} →]\x1b[0m\r\n${content}\r\n`)
      return
    }
    const failed = activity.type === "error"
    const color = failed ? 31 : 32
    const symbol = failed ? "!" : "✓"
    writeOutput(`\r\n\x1b[${color}m[${label} ${symbol}] ${activity.message || ""}\x1b[0m\r\n`)
  },
})
</script>

<template>
  <div ref="container" class="terminal" role="log" aria-label="MicroPython 设备终端"></div>
</template>
