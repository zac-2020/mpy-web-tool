<script setup>
import { computed, onBeforeUnmount, ref } from "vue"
import { ElMessageBox } from "element-plus"
import { ESPLoader, Transport } from "esptool-js"

defineProps({ connected: Boolean })
const emit = defineEmits(["activity"])

function report(type, message = "", content = "") {
  emit("activity", { type, label: "esptool", message, content, timestamp: new Date() })
}

const boardModels = [
  { id: "esp32c3", name: "ESP32-C3", firmware: "MicroPython v1.28.0", url: "https://micropython.org/resources/firmware/ESP32_GENERIC_C3-20260406-v1.28.0.bin", address: "0x0" },
  { id: "esp32s3", name: "ESP32-S3", firmware: "MicroPython v1.28.0", url: "https://micropython.org/resources/firmware/ESP32_GENERIC_S3-20260406-v1.28.0.bin", address: "0x0" },
  { id: "esp32", name: "ESP32", firmware: "MicroPython v1.28.0", url: "https://micropython.org/resources/firmware/ESP32_GENERIC-20260406-v1.28.0.bin", address: "0x1000" },
]

const selectedBoardId = ref("esp32c3")
const downloadUrl = ref(boardModels[0].url)
const images = ref([])
const dragging = ref(false)
const baudRate = ref(460800)
const flashMode = ref("keep")
const flashFrequency = ref("keep")
const flashSize = ref("keep")
const eraseAll = ref(false)
const compress = ref(true)
const operation = ref("")
const progress = ref(0)
const chip = ref("")
const message = ref("")
const messageType = ref("info")
let transport
let loader

const selectedBoard = computed(() => boardModels.find((board) => board.id === selectedBoardId.value))
const supported = computed(() => "serial" in navigator)
const busy = computed(() => operation.value !== "")
const detectedBoard = computed(() => findBoardForChip(chip.value))
const chipMatchesBoard = computed(() => !detectedBoard.value || detectedBoard.value.id === selectedBoard.value.id)
const totalImageSize = computed(() => images.value.reduce((total, image) => total + image.data.length, 0))
const imageError = computed(() => {
  if (!images.value.length) return "请先选择至少一个固件镜像"
  const ranges = []
  for (const image of images.value) {
    if (!/^0x[0-9a-f]+$/i.test(image.address)) return `${image.name} 的烧录地址格式不正确`
    const start = Number.parseInt(image.address, 16)
    const end = start + image.data.length
    if (ranges.some((range) => start < range.end && end > range.start)) return `${image.name} 与其他镜像的地址区间重叠`
    ranges.push({ start, end })
  }
  return ""
})

// 切换板子型号，并同步官方固件下载地址。
function selectBoard() {
  downloadUrl.value = selectedBoard.value.url
}

// 将本地选择或拖放的一个或多个镜像加入待烧录列表。
async function addLocalFiles(files) {
  const selectedFiles = Array.from(files)
  if (!selectedFiles.length) return

  const invalidFiles = selectedFiles.filter((file) => !file.name.toLowerCase().endsWith(".bin"))
  if (invalidFiles.length) {
    message.value = `仅支持 .bin 固件文件：${invalidFiles.map((file) => file.name).join("、")}`
    messageType.value = "error"
    report("error", message.value)
    return
  }

  for (const file of selectedFiles) {
    images.value.push({ name: file.name, address: selectedBoard.value.address, data: new Uint8Array(await file.arrayBuffer()) })
  }
  progress.value = 0
  message.value = `已添加 ${selectedFiles.length} 个 .bin 固件文件`
  messageType.value = "success"
  report("success", message.value)
}

async function selectLocalFiles(event) {
  await addLocalFiles(event.target.files)
  event.target.value = ""
}

async function dropLocalFiles(event) {
  dragging.value = false
  await addLocalFiles(event.dataTransfer.files)
}

function removeImage(index) {
  images.value.splice(index, 1)
  progress.value = 0
  message.value = ""
}

function clearImages() {
  images.value = []
  progress.value = 0
  message.value = ""
}

function findBoardForChip(chipName) {
  const normalized = chipName.toLowerCase().replaceAll("-", "")
  return [...boardModels]
    .sort((left, right) => right.id.length - left.id.length)
    .find((board) => normalized.includes(board.id))
}

function matchBoardToChip() {
  if (!detectedBoard.value) return
  selectedBoardId.value = detectedBoard.value.id
  selectBoard()
}

// 将字节数格式化为便于阅读的容量文本。
function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

// 打开独立烧录串口，进入下载模式并识别芯片。
async function openLoader() {
  if (loader) return true
  message.value = "请选择用于烧录的串口"
  messageType.value = "info"
  report("command", "", "打开烧录串口并识别 ESP 芯片")
  try {
    const port = await navigator.serial.requestPort()
    transport = new Transport(port, false)
    const terminal = {
      clean() {},
      write(data) { report("output", "", String(data)) },
      writeLine(data) { report("output", "", `${data}\n`) },
    }
    loader = new ESPLoader({ transport, baudrate: baudRate.value, terminal, debugLogging: false })
    message.value = "正在进入下载模式并识别芯片…"
    chip.value = await loader.main()
    matchBoardToChip()
    message.value = `已识别 ${chip.value}`
    messageType.value = "success"
    report("success", message.value)
    return true
  } catch (error) {
    message.value = error.message
    messageType.value = "error"
    report("error", error.message)
    await disconnectLoader()
    return false
  }
}

// 由用户单独连接烧录器并识别芯片。
async function connectLoader() {
  operation.value = "connect"
  try { await openLoader() } finally { operation.value = "" }
}

// 释放烧录器占用的串口和连接状态。
async function disconnectLoader() {
  await transport?.disconnect().catch(() => {})
  transport = null
  loader = null
  chip.value = ""
}

// 二次确认后擦除整片 Flash。
async function eraseFlash() {
  try {
    await ElMessageBox.confirm("将擦除设备整片 Flash，原有固件和文件均无法恢复。", "确认擦除", { type: "error", confirmButtonText: "确认擦除" })
  } catch (_error) { return }
  operation.value = "erase"
  report("command", "", "擦除整片 Flash")
  try {
    if (!await openLoader()) return
    message.value = "正在擦除整片 Flash…"
    messageType.value = "info"
    await loader.eraseFlash()
    message.value = "Flash 擦除完成"
    messageType.value = "success"
    report("success", "Flash 擦除完成")
  } catch (error) {
    message.value = error.message
    messageType.value = "error"
    report("error", error.message)
  } finally { operation.value = "" }
}

// 按镜像列表和高级参数写入固件并进行校验。
async function flashFirmware() {
  if (imageError.value) return
  const summary = images.value.map((image) => `${image.name} → ${image.address}`).join("\n")
  try {
    await ElMessageBox.confirm(`板子型号：${selectedBoard.value.name}\n即将写入：\n${summary}${eraseAll.value ? "\n并先擦除整片 Flash" : ""}`, "确认烧录固件", { type: "warning", confirmButtonText: "开始烧录" })
  } catch (_error) { return }
  operation.value = "flash"
  progress.value = 0
  report("command", "", `烧录 ${selectedBoard.value.name}\n${summary}`)
  try {
    if (!await openLoader()) return
    message.value = `正在烧录 ${chip.value}…`
    messageType.value = "info"
    const totalSize = images.value.reduce((total, image) => total + image.data.length, 0)
    const completedSizes = images.value.map((_image, index) => images.value.slice(0, index).reduce((total, image) => total + image.data.length, 0))
    await loader.writeFlash({
      fileArray: images.value.map((image) => ({ data: image.data, address: Number.parseInt(image.address, 16) })),
      flashMode: flashMode.value, flashFreq: flashFrequency.value, flashSize: flashSize.value,
      eraseAll: eraseAll.value, compress: compress.value,
      reportProgress(fileIndex, written) { progress.value = Math.round((completedSizes[fileIndex] + written) * 100 / totalSize) },
    })
    await loader.after("hard_reset")
    progress.value = 100
    message.value = "固件烧录和校验完成，设备已硬复位"
    messageType.value = "success"
    report("success", message.value)
    await disconnectLoader()
  } catch (error) {
    message.value = error.message
    messageType.value = "error"
    report("error", error.message)
  } finally { operation.value = "" }
}

onBeforeUnmount(() => disconnectLoader())
</script>

<template>
  <section class="workspace firmware-workspace">
    <div class="flash-page">
      <header class="flash-page-header">
        <div>
          <h2>固件烧录</h2>
          <p>识别芯片，选择 MicroPython 固件并写入设备。</p>
        </div>
        <el-tag :type="chip ? (chipMatchesBoard ? 'success' : 'warning') : 'info'" size="large">
          {{ chip || '尚未识别芯片' }}
        </el-tag>
      </header>

      <el-alert v-if="connected" title="烧录器需要独占串口，请先断开顶部的 REPL 连接。" type="warning" show-icon :closable="false" />
      <el-alert v-else-if="!supported" title="当前浏览器不支持 Web Serial，请使用桌面版 Chrome 或 Edge。" type="error" show-icon :closable="false" />

      <div class="flash-grid">
        <el-card class="flash-card" shadow="never">
          <template #header>
            <div class="card-title"><strong>芯片与官方固件</strong><span>识别后自动匹配型号</span></div>
          </template>

          <div class="chip-summary">
            <div class="chip-mark">ESP</div>
            <div>
              <strong>{{ chip || '等待连接设备' }}</strong>
              <span>{{ chip ? '烧录串口已占用' : '连接后读取芯片型号' }}</span>
            </div>
            <el-button
              v-if="!chip"
              type="primary"
              plain
              :disabled="connected || !supported || busy"
              :loading="operation === 'connect'"
              @click="connectLoader"
            >
              识别芯片
            </el-button>
            <el-button v-else :disabled="busy" @click="disconnectLoader">释放串口</el-button>
          </div>

          <el-divider />

          <el-form label-position="top">
            <el-form-item label="芯片型号">
              <el-select v-model="selectedBoardId" @change="selectBoard">
                <el-option v-for="board in boardModels" :key="board.id" :label="board.name" :value="board.id" />
              </el-select>
            </el-form-item>
          </el-form>

          <div class="official-firmware">
            <div>
              <strong>{{ selectedBoard.firmware }}</strong>
              <span>{{ selectedBoard.name }} 官方通用固件 · 推荐地址 {{ selectedBoard.address }}</span>
            </div>
            <el-button tag="a" :href="downloadUrl" target="_blank" type="primary">下载固件</el-button>
          </div>
        </el-card>

        <el-card class="flash-card firmware-files" shadow="never">
          <template #header>
            <div class="card-title">
              <strong>待烧录固件</strong>
              <span v-if="images.length">{{ images.length }} 个 · {{ formatSize(totalImageSize) }}</span>
              <span v-else>支持单固件或多分区镜像</span>
            </div>
          </template>

          <label
            :class="['firmware-dropzone', { dragging }]"
            @dragenter.prevent="dragging = true"
            @dragover.prevent
            @dragleave.prevent="dragging = false"
            @drop.prevent="dropLocalFiles"
          >
            <input class="hidden-input" type="file" accept=".bin" multiple @change="selectLocalFiles" />
            <strong>{{ dragging ? '松开以添加固件' : '选择或拖放 .bin 固件' }}</strong>
            <span>按当前芯片推荐地址 {{ selectedBoard.address }} 添加，之后可单独修改</span>
          </label>

          <el-table v-if="images.length" :data="images" class="firmware-table">
            <el-table-column prop="name" label="文件" min-width="180" show-overflow-tooltip />
            <el-table-column label="大小" width="100">
              <template #default="scope">{{ formatSize(scope.row.data.length) }}</template>
            </el-table-column>
            <el-table-column label="烧录地址" width="165">
              <template #default="scope">
                <el-input v-model="scope.row.address" :status="/^0x[0-9a-f]+$/i.test(scope.row.address) ? '' : 'error'" />
              </template>
            </el-table-column>
            <el-table-column width="65">
              <template #default="scope">
                <el-button link type="danger" :disabled="busy" @click="removeImage(scope.$index)">移除</el-button>
              </template>
            </el-table-column>
          </el-table>

          <div v-if="images.length" class="firmware-file-footer">
            <el-text :type="imageError ? 'danger' : 'success'">{{ imageError || '固件和地址检查通过' }}</el-text>
            <el-button link :disabled="busy" @click="clearImages">清空</el-button>
          </div>
        </el-card>
      </div>

      <el-card class="flash-settings-card" shadow="never">
        <template #header><div class="card-title"><strong>烧录参数</strong><span>一般保持默认即可</span></div></template>
        <el-form class="flash-settings" label-position="top">
          <el-form-item label="串口速度">
            <el-select v-model="baudRate" :disabled="!!chip">
              <el-option label="115200" :value="115200" />
              <el-option label="460800（推荐）" :value="460800" />
              <el-option label="921600" :value="921600" />
            </el-select>
          </el-form-item>
          <el-form-item label="写入选项" class="flash-options">
            <div class="flash-option-with-help">
              <el-checkbox v-model="compress">压缩传输</el-checkbox>
              <span>传输前压缩，设备端解压后写入；不会改变固件内容，通常烧录更快，异常时可关闭。</span>
            </div>
            <el-checkbox v-model="eraseAll">写入前擦除整片 Flash</el-checkbox>
          </el-form-item>
        </el-form>

        <el-collapse class="advanced-flash-settings">
          <el-collapse-item title="高级 Flash 参数">
            <el-form class="flash-settings advanced" label-position="top">
              <el-form-item label="Flash 模式">
                <el-select v-model="flashMode"><el-option v-for="value in ['keep', 'dio', 'qio', 'dout', 'qout']" :key="value" :label="value" :value="value" /></el-select>
              </el-form-item>
              <el-form-item label="SPI 频率">
                <el-select v-model="flashFrequency"><el-option v-for="value in ['keep', '80m', '60m', '48m', '40m', '30m', '26m', '20m']" :key="value" :label="value" :value="value" /></el-select>
              </el-form-item>
              <el-form-item label="Flash 容量">
                <el-select v-model="flashSize"><el-option v-for="value in ['keep', 'detect', '2MB', '4MB', '8MB', '16MB', '32MB']" :key="value" :label="value" :value="value" /></el-select>
              </el-form-item>
            </el-form>
          </el-collapse-item>
        </el-collapse>
      </el-card>

      <footer class="flash-actionbar">
        <div class="flash-status">
          <el-alert
            v-if="chip && !chipMatchesBoard"
            :title="`识别到 ${chip}，与所选 ${selectedBoard.name} 不一致`"
            type="warning"
            show-icon
            :closable="false"
          />
          <el-progress
            v-else-if="operation === 'flash' || progress === 100"
            :percentage="progress"
            :status="progress === 100 ? 'success' : undefined"
          />
          <span v-else :class="['flash-message', messageType]">{{ message || '选择固件后即可开始烧录，详细日志显示在底部终端。' }}</span>
        </div>
        <div class="flash-actions">
          <el-button
            type="danger"
            plain
            :disabled="connected || !supported || busy"
            :loading="operation === 'erase'"
            @click="eraseFlash"
          >
            擦除 Flash
          </el-button>
          <el-button
            type="primary"
            size="large"
            :disabled="connected || !supported || !!imageError || busy"
            :loading="operation === 'flash'"
            @click="flashFirmware"
          >
            烧录固件
          </el-button>
        </div>
      </footer>
    </div>
  </section>
</template>
