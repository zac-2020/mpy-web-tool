<script setup>
import { onBeforeUnmount, onMounted, ref } from "vue"
import { Terminal } from "@xterm/xterm"
import { FitAddon } from "@xterm/addon-fit"

const emit = defineEmits(["input"])
const container = ref(null)
let terminal
let fitAddon
let resizeObserver
let copyTarget

function clearCopiedSelection() {
  terminal?.clearSelection()
}

onMounted(() => {
  terminal = new Terminal({
    cursorBlink: true,
    scrollback: 5000,
    convertEol: false,
    fontFamily: "JetBrains Mono, Cascadia Code, Consolas, monospace",
    fontSize: 14,
    theme: {
      background: "#09101c",
      foreground: "#dbeafe",
      cursor: "#22d3ee",
      selectionBackground: "#164e63",
    },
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
  terminal.writeln("\x1b[36mMicroPython 网页工具已就绪，连接设备后可直接使用 REPL。\x1b[0m")
})

onBeforeUnmount(() => {
  copyTarget?.removeEventListener("copy", clearCopiedSelection)
  resizeObserver?.disconnect()
  terminal?.dispose()
})

defineExpose({
  write(bytes) {
    terminal?.write(bytes)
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
      terminal.write(`\r\n\x1b[90m[${label}]\x1b[0m ${content}`)
      return
    }
    if (activity.type === "command") {
      const content = String(activity.content || "").replace(/\r?\n/g, "\r\n")
      terminal.write(`\r\n\x1b[90m${time}\x1b[0m \x1b[36m[${label} →]\x1b[0m\r\n${content}\r\n`)
      return
    }
    const failed = activity.type === "error"
    const color = failed ? 31 : 32
    const symbol = failed ? "!" : "✓"
    terminal.write(`\r\n\x1b[${color}m[${label} ${symbol}] ${activity.message || ""}\x1b[0m\r\n`)
  },
})
</script>

<template>
  <div ref="container" class="terminal" role="log" aria-label="MicroPython 设备终端"></div>
</template>
