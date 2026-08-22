<script setup>
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref } from "vue"
import FilePanel from "./components/FilePanel.vue"
import TerminalPanel from "./components/TerminalPanel.vue"
import ToolLibraryPanel from "./components/ToolLibraryPanel.vue"
import { releaseNotes } from "./release_notes.js"
import { DeviceSession } from "./services/device_session.js"
import { FileService } from "./services/file_service.js"
import { WebSerialTransport } from "./transports/web_serial.js"
import { WebReplTransport } from "./transports/webrepl.js"

const FirmwareFlasherPanel = defineAsyncComponent(() => import("./components/FirmwareFlasherPanel.vue"))
const ProjectPanel = defineAsyncComponent(() => import("./components/ProjectPanel.vue"))

const session = new DeviceSession()
const terminal = ref(null)
const connected = ref(false)
const connecting = ref(false)
const transportType = ref("serial")
const baudRate = ref(115200)
const webreplAddress = ref("192.168.4.1")
const webreplPassword = ref("")
const activeTab = ref("files")
const status = ref("未连接")
const terminalExpanded = ref(true)
const showRunner = ref(false)
const runnerMode = ref("snippet")
const scriptCode = ref("print('Hello from MicroPython')")
const scriptInput = ref(null)
const deviceFiles = ref([])
const selectedDeviceFile = ref("")
const loadingDeviceFiles = ref(false)
const showReleaseNotes = ref(false)
const appVersion = __APP_VERSION__

const transportLabel = computed(() => transportType.value === "serial" ? "USB 串口" : "WebREPL")
const workspaces = [
  { id: "files", label: "设备文件" },
  { id: "project", label: "项目管理" },
  { id: "firmware", label: "固件烧录" },
  { id: "tools", label: "调试工具" },
]
const unsubscribers = []

function writeNotice(type, label, message) {
  terminal.value?.writeNotice({ type, label, message, timestamp: new Date() })
}

onMounted(() => {
  unsubscribers.push(
    session.onBytes((bytes) => terminal.value?.write(bytes)),
    session.onActivity((activity) => terminal.value?.writeNotice(activity)),
    session.onDisconnect((error) => {
      connected.value = false
      deviceFiles.value = []
      selectedDeviceFile.value = ""
      status.value = error?.message || "连接已断开"
    }),
  )
})

onBeforeUnmount(() => {
  for (const unsubscribe of unsubscribers) unsubscribe()
  session.disconnect().catch(() => {})
})

async function connect() {
  connecting.value = true
  status.value = `正在连接${transportLabel.value}…`
  try {
    const transport = transportType.value === "serial"
      ? new WebSerialTransport()
      : new WebReplTransport()
    const options = transportType.value === "serial"
      ? { baudRate: baudRate.value }
      : { url: webreplAddress.value, password: webreplPassword.value }
    await session.connect(transport, options)
    connected.value = true
    terminalExpanded.value = true
    status.value = `${transportLabel.value}已连接`
    writeNotice("success", "连接", `${transportLabel.value}已连接`)
    terminal.value?.focus()
  } catch (error) {
    status.value = error.message
    writeNotice("error", "连接", error.message)
    await session.disconnect().catch(() => {})
  } finally {
    connecting.value = false
  }
}

async function disconnect() {
  await session.disconnect()
  connected.value = false
  status.value = "已断开"
  writeNotice("success", "连接", "设备连接已主动断开")
}

async function sendTerminal(data) {
  if (!connected.value) return
  try {
    await session.write(data)
  } catch (error) {
    status.value = error.message
    writeNotice("error", "终端", error.message)
  }
}

async function runControl(label, action) {
  if (!connected.value) return
  try {
    await action()
    writeNotice("success", label, "命令已发送")
  } catch (error) {
    status.value = error.message
    writeNotice("error", label, error.message)
  }
}

async function executeScript() {
  if (!connected.value || !scriptCode.value.trim()) return
  terminalExpanded.value = true
  status.value = "正在通过 Raw REPL 执行代码…"
  try {
    await session.executeRaw(scriptCode.value)
    status.value = "代码执行完成，设备处于普通 REPL"
  } catch (error) {
    status.value = `执行失败：${error.message}`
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
  status.value = "正在扫描设备 Python 文件…"
  try {
    deviceFiles.value = await new FileService(session).listPythonFiles("/")
    if (!deviceFiles.value.includes(selectedDeviceFile.value)) {
      selectedDeviceFile.value = deviceFiles.value.includes("/main.py")
        ? "/main.py"
        : (deviceFiles.value[0] || "")
    }
    status.value = `找到 ${deviceFiles.value.length} 个 Python 文件，设备处于普通 REPL`
  } catch (error) {
    status.value = `扫描失败：${error.message}`
  } finally {
    loadingDeviceFiles.value = false
  }
}

async function executeDeviceFile() {
  if (!connected.value || !selectedDeviceFile.value) return
  terminalExpanded.value = true
  status.value = `正在启动 ${selectedDeviceFile.value}…`
  try {
    await session.executeFile(selectedDeviceFile.value)
    status.value = `${selectedDeviceFile.value} 已启动，可在终端中查看输出或使用 Ctrl-C 中断`
    terminal.value?.focus()
  } catch (error) {
    status.value = `启动失败：${error.message}`
  }
}

function loadScript(event) {
  const file = event.target.files[0]
  if (!file) return
  file.text().then((text) => {
    scriptCode.value = text
    terminalExpanded.value = true
    showRunner.value = true
  })
  event.target.value = ""
}
</script>

<template>
  <div class="app-shell">
    <header class="topbar">
      <div class="brand">
        <span class="brand-mark">µ</span>
        <div class="brand-copy">
          <div class="brand-title-row">
            <strong>ESP32 MicroPython 工作台</strong>
            <button type="button" class="version-badge" aria-label="查看版本更新说明" @click="showReleaseNotes = true">
              v{{ appVersion }}
            </button>
          </div>
          <small>烧录 · 文件 · 调试 · REPL</small>
        </div>
      </div>

      <div class="connection-controls">
        <el-select v-model="transportType" :disabled="connected || connecting" style="width: 130px">
          <el-option label="Web Serial" value="serial" />
          <el-option label="WebREPL" value="webrepl" />
        </el-select>
        <template v-if="transportType === 'serial'">
          <el-select v-model="baudRate" :disabled="connected || connecting" style="width: 120px">
            <el-option label="9600" :value="9600" />
            <el-option label="115200" :value="115200" />
            <el-option label="460800" :value="460800" />
          </el-select>
        </template>
        <template v-else>
          <el-input v-model="webreplAddress" :disabled="connected || connecting" placeholder="192.168.1.100 或 ws://…" style="width: 220px" />
          <el-input v-model="webreplPassword" :disabled="connected || connecting" type="password" show-password placeholder="WebREPL 密码" style="width: 170px" />
        </template>
        <el-button v-if="!connected" type="primary" :loading="connecting" @click="connect">连接设备</el-button>
        <el-button v-else type="danger" plain @click="disconnect">断开连接</el-button>
      </div>
    </header>

    <div class="statusbar">
      <el-tag :type="connected ? 'success' : 'info'" size="small" effect="dark">{{ connected ? '在线' : '离线' }}</el-tag>
      <span>{{ status }}</span>
      <span class="compatibility" v-if="transportType === 'serial' && !WebSerialTransport.isSupported()">当前浏览器不支持 Web Serial</span>
    </div>

    <nav class="workspace-nav" aria-label="工作区">
      <div class="workspace-tabs">
        <button
          v-for="workspace in workspaces"
          :key="workspace.id"
          type="button"
          :class="['workspace-tab', { active: activeTab === workspace.id }]"
          @click="activeTab = workspace.id"
        >
          {{ workspace.label }}
        </button>
      </div>
      <span class="workspace-hint">工具命令和设备输出会同步显示在下方终端</span>
    </nav>

    <main class="content">
      <FilePanel v-if="activeTab === 'files'" :session="session" :connected="connected" />
      <ProjectPanel v-if="activeTab === 'project'" :session="session" :connected="connected" />
      <FirmwareFlasherPanel v-if="activeTab === 'firmware'" :connected="connected" @activity="terminal?.writeNotice($event)" />
      <ToolLibraryPanel v-if="activeTab === 'tools'" :session="session" :connected="connected" />
    </main>

    <section :class="['terminal-dock', { collapsed: !terminalExpanded, 'runner-open': terminalExpanded && showRunner }]">
      <header class="terminal-dock-header" @dblclick="terminalExpanded = !terminalExpanded">
        <div class="terminal-title">
          <span :class="['status-dot', { online: connected }]"></span>
          <strong>设备终端</strong>
          <span>{{ connected ? transportLabel : '等待连接' }}</span>
        </div>
        <div class="dock-actions" @dblclick.stop>
          <button type="button" :disabled="!connected" @click="runControl('中断', () => session.interrupt())">中断</button>
          <button type="button" :disabled="!connected" @click="runControl('软复位', () => session.softReset())">软复位</button>
          <button type="button" :class="{ active: showRunner }" @click="terminalExpanded = true; showRunner = !showRunner">执行代码</button>
          <button type="button" @click="terminal?.clear()">清屏</button>
          <button type="button" :aria-expanded="terminalExpanded" @click="terminalExpanded = !terminalExpanded">
            {{ terminalExpanded ? '收起' : '展开' }}
          </button>
        </div>
      </header>

      <div v-show="terminalExpanded" :class="['terminal-dock-body', { 'with-runner': showRunner }]">
        <TerminalPanel ref="terminal" @input="sendTerminal" />
        <aside v-if="showRunner" class="script-runner">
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
            <label for="device-python-file">设备中的 Python 文件</label>
            <select id="device-python-file" v-model="selectedDeviceFile" :disabled="!connected || loadingDeviceFiles">
              <option value="" disabled>{{ deviceFiles.length ? '请选择文件' : '点击刷新文件开始扫描' }}</option>
              <option v-for="file in deviceFiles" :key="file" :value="file">{{ file }}</option>
            </select>
            <p>文件将在普通 REPL 中启动，输出持续显示在终端；长时间运行的程序可用 Ctrl-C 中断。</p>
          </div>

          <footer>
            <span v-if="runnerMode === 'snippet'">Raw REPL 执行并等待代码结束</span>
            <span v-else>{{ selectedDeviceFile || '尚未选择设备文件' }}</span>
            <button
              type="button"
              class="primary"
              :disabled="!connected || (runnerMode === 'snippet' ? !scriptCode.trim() : !selectedDeviceFile)"
              @click="runnerMode === 'snippet' ? executeScript() : executeDeviceFile()"
            >
              {{ runnerMode === 'snippet' ? '执行' : '运行文件' }}
            </button>
          </footer>
        </aside>
      </div>
    </section>

    <el-dialog
      v-model="showReleaseNotes"
      title="版本更新"
      width="min(620px, calc(100vw - 24px))"
      align-center
      class="release-notes-dialog"
    >
      <div class="release-notes">
        <article v-for="release in releaseNotes" :key="release.version" class="release-entry">
          <header>
            <span class="release-version">v{{ release.version }}</span>
            <span v-if="release.version === appVersion" class="release-current">当前</span>
            <time :datetime="release.date">{{ release.date }}</time>
          </header>
          <h3>{{ release.title }}</h3>
          <p>{{ release.summary }}</p>
          <section v-for="section in release.sections" :key="section.title">
            <h4>{{ section.title }}</h4>
            <ul>
              <li v-for="item in section.items" :key="item">{{ item }}</li>
            </ul>
          </section>
        </article>
      </div>
      <template #footer>
        <div class="release-dialog-footer">
          <span>当前版本 v{{ appVersion }}</span>
          <el-button type="primary" @click="showReleaseNotes = false">知道了</el-button>
        </div>
      </template>
    </el-dialog>
  </div>
</template>
