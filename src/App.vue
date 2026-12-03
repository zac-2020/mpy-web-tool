<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue"
import { RouterView, useRoute, useRouter } from "vue-router"
import AppSidebar from "./components/AppSidebar.vue"
import TerminalPanel from "./components/TerminalPanel.vue"
import { readLayoutStyle, writeLayoutStyle } from "./layout_preferences.js"
import { preferences, savePreference } from "./preferences.js"
import { DeviceSession } from "./services/device_session.js"
import { FileService } from "./services/file_service.js"
import { notifyError, notifySuccess } from "./services/notification.js"
import { nextThemeMode, resolvedTheme } from "./theme.js"
import { WebSerialTransport } from "./transports/web_serial.js"
import { WebReplTransport } from "./transports/webrepl.js"

const session = new DeviceSession()
const route = useRoute()
const router = useRouter()
const terminal = ref(null)
const connected = ref(false)
const connecting = ref(false)
const selectingDevice = ref(false)
const flashing = ref(false)
const serialPortSelected = ref(false)
const serialPortInfo = ref(null)
const serialPortSelectionId = ref(0)
const transportType = computed({
  get: () => preferences.transportType,
  set: (value) => savePreference("transportType", value),
})
const baudRate = computed({
  get: () => preferences.baudRate,
  set: (value) => savePreference("baudRate", value),
})
const setControlSignals = computed({
  get: () => preferences.setControlSignals,
  set: (value) => savePreference("setControlSignals", value),
})
const webreplAddress = ref("192.168.4.1")
const webreplPassword = ref("")
const terminalExpanded = ref(preferences.terminalExpanded)
const terminalMaximized = ref(false)
const navigationStyle = ref(readLayoutStyle())
const showRunner = ref(false)
const runnerMode = ref("snippet")
const scriptCode = ref("print('Hello from MicroPython')")
const scriptInput = ref(null)
const deviceFiles = ref([])
const selectedDeviceFile = ref("")
const loadingDeviceFiles = ref(false)
const deviceEntryEnabled = computed({
  get: () => preferences.deviceEntryEnabled,
  set: (value) => savePreference("deviceEntryEnabled", value),
})
const deviceEntryName = ref(preferences.deviceEntryName)
const validDeviceEntryName = computed(() => /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(deviceEntryName.value))
const showConnectionSettings = ref(false)
const terminalSize = ref(preferences.terminalHeight + "%")
const appVersion = __APP_VERSION__
let selectedSerialPort = null

const transportLabel = computed(() => transportType.value === "serial" ? "USB 串口" : "WebREPL")
const deviceSummary = computed(() => {
  if (transportType.value === "serial" && serialPortInfo.value) {
    return `${connected.value ? "USB 串口" : "已选择"} · ${serialPortInfo.value.name} · ${baudRate.value}`
  }
  return connected.value ? `WebREPL · ${webreplAddress.value}` : "设备未连接"
})
const activeWorkspace = computed(() => route.meta.workspace || "device-files")
const flashPortAvailable = computed(() => transportType.value === "serial" && serialPortSelected.value)
const workspaceGroups = [
  { label: "工作区", items: [
    { id: "device-files", icon: "▣", label: "设备文件管理", routeName: "device-files" },
    { id: "firmware", icon: "⇩", label: "固件烧录", routeName: "firmware" },
  ] },
  { label: "工具", items: [
    { id: "project-tools", icon: "◆", label: "项目工具", routeName: "project-tools" },
    { id: "debug-tools", icon: "⌁", label: "调试工具", routeName: "debug-tools" },
  ] },
  { label: "系统", items: [
    { id: "settings", icon: "⚙", label: "设置", routeName: "settings" },
    { id: "about", icon: "ⓘ", label: "关于与版本", routeName: "about" },
  ] },
]
const unsubscribers = []
const workspaces = workspaceGroups.flatMap((group) => group.items)

const themeModeLabel = computed(() => {
  if (preferences.themeMode === "light") return "☀ 浅色"
  if (preferences.themeMode === "dark") return "☾ 深色"
  return "◐ 自动"
})
const themeModeTooltip = computed(() => {
  const modeText = preferences.themeMode === "auto"
    ? `自动（当前${resolvedTheme.value === "dark" ? "深色" : "浅色"}）`
    : (preferences.themeMode === "dark" ? "深色" : "浅色")
  return `主题：${modeText}，点击切换`
})

function cycleThemeMode() {
  savePreference("themeMode", nextThemeMode(preferences.themeMode))
}

function navigateWorkspace(workspaceId) {
  const workspace = workspaces.find((item) => item.id === workspaceId)
  if (!workspace) return
  router.push({ name: workspace.routeName })
}

watch(() => preferences.terminalExpanded, (value) => {
  terminalExpanded.value = value
  if (!value) terminalMaximized.value = false
})

watch(() => preferences.terminalHeight, (value) => {
  terminalSize.value = value + "%"
})
watch(deviceEntryName, (value) => {
  if (validDeviceEntryName.value) savePreference("deviceEntryName", value)
})
function selectNavigationStyle(style) {
  navigationStyle.value = writeLayoutStyle(style)
}

function toggleTerminalExpanded() {
  terminalExpanded.value = !terminalExpanded.value
  terminalMaximized.value = false
}

function toggleTerminalMaximized() {
  terminalExpanded.value = true
  terminalMaximized.value = !terminalMaximized.value
}


function writeNotice(type, label, message) {
  terminal.value?.writeNotice({ type, label, message, timestamp: new Date() })
}

async function scrollTerminalToBottom() {
  const wasCollapsed = !terminalExpanded.value
  terminalExpanded.value = true
  await nextTick()
  if (wasCollapsed) await new Promise((resolve) => setTimeout(resolve, 200))
  terminal.value?.scrollToBottom()
}

onMounted(() => {
  unsubscribers.push(
    session.onBytes((bytes) => terminal.value?.write(bytes)),
    session.onActivity((activity) => terminal.value?.writeNotice(activity)),
    session.onDisconnect((error) => {
      connected.value = false
      deviceFiles.value = []
      selectedDeviceFile.value = ""
      notifyError(error || "设备连接已断开", "设备连接已断开")
    }),
  )
})

onBeforeUnmount(() => {
  for (const unsubscribe of unsubscribers) unsubscribe()
  session.disconnect().catch(() => {})
})

async function connect() {
  if (flashing.value) return
  if (transportType.value === "serial" && !selectedSerialPort) {
    notifyError("请先选择设备，再连接串口", "尚未选择设备")
    return
  }
  connecting.value = true
  try {
    const transport = transportType.value === "serial"
      ? new WebSerialTransport()
      : new WebReplTransport()
    const options = transportType.value === "serial"
      ? { baudRate: baudRate.value, port: selectedSerialPort, setControlSignals: setControlSignals.value }
      : { url: webreplAddress.value, password: webreplPassword.value }
    await session.connect(transport, options)
    if (transportType.value === "serial") {
      selectedSerialPort = transport.port
      serialPortSelected.value = true
    }
    connected.value = true
    terminalExpanded.value = true
    writeNotice("success", "连接", `${transportLabel.value}已连接`)
    notifySuccess(`${transportLabel.value}已连接`, "设备连接")
    terminal.value?.focus()
  } catch (error) {
    writeNotice("error", "连接", error.message)
    notifyError(error, "设备连接失败")
    await session.disconnect().catch(() => {})
  } finally {
    connecting.value = false
  }
}

async function disconnect() {
  try {
    await session.disconnect()
    connected.value = false
    writeNotice("success", "连接", "设备连接已主动断开")
    notifySuccess("设备连接已主动断开", "设备连接")
  } catch (error) {
    notifyError(error, "断开设备失败")
  }
}

async function selectSerialDevice() {
  if (flashing.value || connecting.value || selectingDevice.value) return
  selectingDevice.value = true
  try {
    const port = await WebSerialTransport.selectPort()
    if (connected.value) {
      await session.disconnect()
      connected.value = false
      deviceFiles.value = []
      selectedDeviceFile.value = ""
    }
    transportType.value = "serial"
    selectedSerialPort = port
    serialPortSelected.value = true
    serialPortInfo.value = WebSerialTransport.describePort(port)
    serialPortSelectionId.value += 1
    writeNotice("success", "设备选择", "已选择 Web Serial 设备")
    notifySuccess("设备已选择，可以连接或直接执行固件操作", "设备选择")
  } catch (error) {
    notifyError(error, "选择设备失败")
  } finally {
    selectingDevice.value = false
  }
}

async function acquireFlashPort() {
  if (transportType.value !== "serial") throw new Error("当前连接方式是 WebREPL，请先在左侧切换为 Web Serial")
  if (!selectedSerialPort) throw new Error("尚未选择 USB 串口，请先在左侧选择并连接设备")
  if (flashing.value) throw new Error("设备正在执行固件操作")
  flashing.value = true
  try {
    if (connected.value) {
      writeNotice("command", "固件烧录", "正在释放 REPL 串口并切换到烧录模式")
      await session.disconnect()
      connected.value = false
      deviceFiles.value = []
      selectedDeviceFile.value = ""
    }
    return selectedSerialPort
  } catch (error) {
    flashing.value = false
    throw error
  }
}

function releaseFlashPort() {
  flashing.value = false
}

async function sendTerminal(data) {
  if (!connected.value) return
  try {
    await session.write(data)
  } catch (error) {
    writeNotice("error", "终端", error.message)
    notifyError(error, "终端发送失败")
  }
}

async function runControl(label, action) {
  if (!connected.value) return
  try {
    await action()
    writeNotice("success", label, "命令已发送")
    notifySuccess("命令已发送", label)
  } catch (error) {
    writeNotice("error", label, error.message)
    notifyError(error, `${label}失败`)
  }
}

async function executeScript() {
  if (!connected.value || !scriptCode.value.trim()) return
  terminalExpanded.value = true
  try {
    await session.executeRaw(scriptCode.value)
    notifySuccess("代码执行完成，设备处于普通 REPL", "执行代码")
  } catch (error) {
    notifyError(error, "执行代码失败")
  }
}

async function selectRunnerMode(mode) {
  runnerMode.value = mode
  terminalExpanded.value = true
  if (mode === "device" && connected.value && !deviceFiles.value.length) {
    await refreshDeviceFiles()
  }
}

async function refreshDeviceFiles() {
  if (!connected.value || loadingDeviceFiles.value) return
  loadingDeviceFiles.value = true
  try {
    deviceFiles.value = await new FileService(session).listRunnableFiles("/")
    if (!deviceFiles.value.includes(selectedDeviceFile.value)) {
      selectedDeviceFile.value = deviceFiles.value.includes("/main.py")
        ? "/main.py"
        : (deviceFiles.value[0] || "")
    }
    notifySuccess(`找到 ${deviceFiles.value.length} 个可运行文件`, "扫描设备文件")
  } catch (error) {
    notifyError(error, "扫描设备文件失败")
  } finally {
    loadingDeviceFiles.value = false
  }
}

async function executeDeviceFile() {
  if (!connected.value || !selectedDeviceFile.value) return
  terminalExpanded.value = true
  try {
    await session.executeFile(selectedDeviceFile.value, deviceEntryEnabled.value ? deviceEntryName.value : null)
    notifySuccess(`${selectedDeviceFile.value} 已启动`, "运行设备文件")
    terminal.value?.focus()
  } catch (error) {
    notifyError(error, "运行设备文件失败")
  }
}

function loadScript(event) {
  const file = event.target.files[0]
  if (!file) return
  file.text().then((text) => {
    scriptCode.value = text
    terminalExpanded.value = true
    showRunner.value = true
    notifySuccess(`已载入 ${file.name}`, "执行代码")
  }).catch((error) => notifyError(error, "载入代码文件失败"))
  event.target.value = ""
}
</script>

<template>
  <el-container class="app-shell" direction="vertical">
    <el-header class="topbar" height="54px">
      <div class="brand">
        <span class="brand-mark">µ</span>
        <div class="brand-copy">
          <div class="brand-title-row">
            <strong>ESP32 MicroPython 工作台</strong>
            <button type="button" class="version-badge" aria-label="查看关于与版本" @click="router.push({ name: 'about' })">
              v{{ appVersion }}
            </button>
          </div>
          <small>烧录 · 文件 · 调试 · REPL</small>
        </div>
      </div>
      <el-menu v-if="navigationStyle === '2'" :default-active="activeWorkspace" mode="horizontal" class="topbar-menu" @select="navigateWorkspace">
        <el-menu-item v-for="workspace in workspaces" :key="workspace.id" :index="workspace.id">
          {{ workspace.label }}
        </el-menu-item>
      </el-menu>
      <el-space>
        <el-tag :type="connected ? 'success' : 'info'" effect="plain">{{ deviceSummary }}</el-tag>
        <el-tooltip :content="themeModeTooltip" placement="bottom">
          <el-button plain @click="cycleThemeMode">{{ themeModeLabel }}</el-button>
        </el-tooltip>
        <el-button plain @click="showConnectionSettings = true">连接设置</el-button>
        <el-button
          v-if="transportType === 'serial'"
          plain
          :loading="selectingDevice"
          :disabled="connecting || flashing"
          @click="selectSerialDevice"
        >
          选择
        </el-button>
        <el-button
          v-if="!connected"
          type="primary"
          :loading="connecting"
          :disabled="flashing || selectingDevice || (transportType === 'serial' && !serialPortSelected)"
          @click="connect"
        >
          连接
        </el-button>
        <el-button v-else type="danger" plain :disabled="flashing" @click="disconnect">断开</el-button>
      </el-space>
    </el-header>
    <el-container class="app-body">
      <el-aside
        v-if="navigationStyle === '1'"
        id="workspace-sidebar"
        class="workspace-sidebar"
        width="190px"
      >
        <div class="workspace-navigation">
          <section v-for="group in workspaceGroups" :key="group.label">
            <el-text type="info" size="small" class="sidebar-section-title">{{ group.label }}</el-text>
            <el-menu
              :default-active="activeWorkspace"
              class="sidebar-menu"
              @select="navigateWorkspace"
            >
              <el-menu-item v-for="workspace in group.items" :key="workspace.id" :index="workspace.id">
                <span class="workspace-menu-icon">{{ workspace.icon }}</span>
                <span>{{ workspace.label }}</span>
              </el-menu-item>
            </el-menu>
          </section>
        </div>
      </el-aside>

      <el-container class="main-workbench" direction="vertical">
        <el-splitter
          :class="{
            'terminal-collapsed': !terminalExpanded,
            'terminal-maximized': terminalExpanded && terminalMaximized,
          }"
          layout="vertical"
        >
          <el-splitter-panel :min="240">
            <el-main class="content">
              <RouterView v-slot="{ Component, route: activeRoute }">
                <component
                  :is="Component"
                  v-if="activeRoute.meta.workspace === 'firmware'"
                  :serial-port-available="flashPortAvailable"
                  :serial-port-selection-id="serialPortSelectionId"
                  :acquire-serial-port="acquireFlashPort"
                  :release-serial-port="releaseFlashPort"
                  @activity="terminal?.writeNotice($event)"
                />
                <component
                  :is="Component"
                  v-else-if="activeRoute.meta.workspace === 'settings'"
                  :navigation-style="navigationStyle"
                  :connected="connected"
                  @update:navigation-style="selectNavigationStyle"
                />
                <component
                  :is="Component"
                  v-else-if="activeRoute.meta.workspace === 'about'"
                />
                <component
                  :is="Component"
                  v-else
                  :session="session"
                  :connected="connected"
                />
              </RouterView>
            </el-main>
          </el-splitter-panel>

          <el-splitter-panel
            :size="terminalExpanded ? terminalSize : 41"
            :min="terminalExpanded ? 160 : 41"
            :max="terminalExpanded ? '70%' : 41"
            :resizable="terminalExpanded && !terminalMaximized"
            @update:size="terminalExpanded && !terminalMaximized && (terminalSize = $event)"
          >
            <section class="terminal-dock">
      <header class="terminal-dock-header" @dblclick="toggleTerminalExpanded">
        <div class="terminal-title">
          <span :class="['status-dot', { online: connected }]"></span>
          <strong>设备终端</strong>
          <span>{{ connected ? transportLabel : '等待连接' }}</span>
        </div>
        <div class="dock-actions" @dblclick.stop>
          <button type="button" :disabled="!connected" @click="runControl('中断', () => session.interrupt())">中断</button>
          <button type="button" :disabled="!connected" @click="runControl('软复位', () => session.softReset())">软复位</button>
          <button type="button" :class="{ active: showRunner }" @click="terminalExpanded = true; showRunner = !showRunner">执行代码</button>
          <button type="button" @click="scrollTerminalToBottom">到底部</button>
          <button type="button" @click="terminal?.clear()">清屏</button>
          <button type="button" :aria-pressed="terminalMaximized" @click="toggleTerminalMaximized">
            {{ terminalMaximized ? '还原' : '最大化' }}
          </button>
          <button type="button" :aria-expanded="terminalExpanded" @click="toggleTerminalExpanded">
            {{ terminalExpanded ? '收起' : '展开' }}
          </button>
        </div>
      </header>

      <el-row v-show="terminalExpanded" class="terminal-dock-body">
        <el-col :span="showRunner ? 18 : 24" class="terminal-pane">
          <TerminalPanel
            ref="terminal"
            :font-size="preferences.terminalFontSize"
            :auto-scroll="preferences.terminalAutoScroll"
            :theme="resolvedTheme"
            @input="sendTerminal"
          />
        </el-col>
        <el-col v-if="showRunner" :span="6" class="runner-pane">
          <aside class="script-runner">
          <header>
            <div class="runner-tabs">
              <button type="button" :class="{ active: runnerMode === 'snippet' }" @click="selectRunnerMode('snippet')">代码片段</button>
              <button type="button" :class="{ active: runnerMode === 'device' }" @click="selectRunnerMode('device')">设备文件</button>
            </div>
            <button v-if="runnerMode === 'snippet'" type="button" @click="scriptInput?.click()">载入 .py</button>
            <button v-else type="button" :disabled="!connected || loadingDeviceFiles" @click="refreshDeviceFiles">
              {{ loadingDeviceFiles ? '扫描中…' : '刷新文件' }}
            </button>
          </header>
          <input ref="scriptInput" class="hidden-input" type="file" accept=".py,text/x-python" @change="loadScript" />

          <textarea
            v-if="runnerMode === 'snippet'"
            v-model="scriptCode"
            class="script-editor"
            spellcheck="false"
            aria-label="待执行的 MicroPython 代码"
          ></textarea>
          <div v-else class="device-file-runner">
            <label for="device-python-file">设备中的可运行文件</label>
            <select id="device-python-file" v-model="selectedDeviceFile" :disabled="!connected || loadingDeviceFiles">
              <option value="" disabled>{{ deviceFiles.length ? '请选择文件' : '点击刷新文件开始扫描' }}</option>
              <option v-for="file in deviceFiles" :key="file" :value="file">{{ file }}</option>
            </select>
            <el-switch v-model="deviceEntryEnabled" active-text="调用入口函数" inactive-text="仅导入模块" />
            <label for="device-entry-name">入口函数</label>
            <input
              id="device-entry-name"
              v-model="deviceEntryName"
              type="text"
              maxlength="64"
              placeholder="start"
              :disabled="!deviceEntryEnabled"
              :aria-invalid="deviceEntryEnabled && !validDeviceEntryName"
            />
            <p>文件将在普通 REPL 中启动，输出持续显示在终端；长时间运行的程序可用 Ctrl-C 中断。</p>
          </div>

          <footer>
            <span v-if="runnerMode === 'snippet'">Raw REPL 执行并等待代码结束</span>
            <span v-else>{{ selectedDeviceFile || '尚未选择设备文件' }}</span>
            <button
              type="button"
              class="primary"
              :disabled="!connected || (runnerMode === 'snippet' ? !scriptCode.trim() : (!selectedDeviceFile || (deviceEntryEnabled && !validDeviceEntryName)))"
              @click="runnerMode === 'snippet' ? executeScript() : executeDeviceFile()"
            >
              {{ runnerMode === 'snippet' ? '执行' : '运行文件' }}
            </button>
          </footer>
          </aside>
        </el-col>
      </el-row>
            </section>
          </el-splitter-panel>
        </el-splitter>
      </el-container>
    </el-container>

    <el-dialog
      v-model="showConnectionSettings"
      title="连接设置"
      width="420px"
      align-center
      class="connection-settings-dialog"
    >
      <AppSidebar
        v-model:transport-type="transportType"
        v-model:baud-rate="baudRate"
        v-model:set-control-signals="setControlSignals"
        v-model:webrepl-address="webreplAddress"
        v-model:webrepl-password="webreplPassword"
        :connected="connected"
        :connecting="connecting"
        :selecting-device="selectingDevice"
        :flashing="flashing"
        :serial-port-selected="serialPortSelected"
        :serial-port-info="serialPortInfo"
        :web-serial-supported="WebSerialTransport.isSupported()"
      />
    </el-dialog>

  </el-container>
</template>
