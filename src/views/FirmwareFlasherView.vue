<script setup>
import { computed, onBeforeUnmount, ref, watch } from "vue"
import { ESPLoader, Transport } from "esptool-js"
import OperationProgressDialog from "../components/OperationProgressDialog.vue"
import WorkspacePage from "../components/WorkspacePage.vue"
import { notifyError, notifySuccess } from "../services/notification.js"

const props = defineProps({
  serialPortAvailable: Boolean,
  serialPortSelectionId: { type: Number, default: 0 },
  acquireSerialPort: { type: Function, required: true },
  releaseSerialPort: { type: Function, required: true },
})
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
const settingsVisible = ref(false)
const operation = ref("")
const progress = ref(0)
const chip = ref("")
const deviceInfo = ref(null)
let transport
let loader

const selectedBoard = computed(() => boardModels.find((board) => board.id === selectedBoardId.value))
const supported = computed(() => "serial" in navigator)
const busy = computed(() => operation.value !== "")
const progressDialogVisible = computed(() => operation.value === "erase" || operation.value === "flash")
const progressDialogTitle = computed(() => operation.value === "erase" ? "擦除 Flash" : "烧录固件")
const progressDialogMessage = computed(() => {
  if (operation.value === "erase") return "正在擦除整片 Flash，请勿断开设备…"
  if (progress.value === 0) return "正在连接设备并准备写入固件…"
  return `正在写入并校验固件，已完成 ${progress.value}%…`
})
const detectedBoard = computed(() => findBoardForChip(chip.value))
const chipMatchesBoard = computed(() => !detectedBoard.value || detectedBoard.value.id === selectedBoard.value.id)
const totalImageSize = computed(() => images.value.reduce((total, image) => total + image.data.length, 0))
const flashConfirmation = computed(() => `确认向 ${selectedBoard.value.name} 写入 ${images.value.length} 个固件镜像${eraseAll.value ? "，并先擦除整片 Flash" : ""}？`)
const deviceInfoRows = computed(() => {
  if (!deviceInfo.value) return []
  const info = deviceInfo.value
  const features = Array.isArray(info.features) ? info.features.join("、") : info.features
  return [
    { label: "芯片型号", value: chip.value || info.description || "-" },
    { label: "芯片系列", value: info.family || "-" },
    { label: "芯片版本", value: info.revision === null || info.revision === undefined ? "-" : `Revision ${info.revision}` },
    { label: "晶振频率", value: info.crystal === null || info.crystal === undefined ? "-" : `${info.crystal} MHz` },
    { label: "MAC 地址", value: info.mac || "-" },
    { label: "芯片特性", value: features || "-" },
  ]
})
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
    const errorMessage = `仅支持 .bin 固件文件：${invalidFiles.map((file) => file.name).join("、")}`
    report("error", errorMessage)
    notifyError(errorMessage, "固件文件无效")
    return
  }

  for (const file of selectedFiles) {
    images.value.push({ name: file.name, address: selectedBoard.value.address, data: new Uint8Array(await file.arrayBuffer()) })
  }
  progress.value = 0
  const successMessage = `已添加 ${selectedFiles.length} 个 .bin 固件文件`
  report("success", successMessage)
  notifySuccess(successMessage, "待烧录固件")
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
}

function clearImages() {
  images.value = []
  progress.value = 0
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

async function readDeviceInfo(description) {
  const target = loader?.chip
  if (!target) return null
  const safely = async (reader) => {
    try { return await reader() } catch (_error) { return null }
  }
  return {
    description,
    family: target.CHIP_NAME || "ESP",
    revision: target.getChipRevision ? await safely(() => target.getChipRevision(loader)) : null,
    features: await safely(() => target.getChipFeatures(loader)),
    crystal: await safely(() => target.getCrystalFreq(loader)),
    mac: await safely(() => target.readMac(loader)),
  }
}

watch(
  () => props.serialPortSelectionId,
  () => {
    chip.value = ""
    deviceInfo.value = null
  },
)

// 复用应用中已经选择的 Web Serial 设备并进入下载模式。
async function openLoader() {
  if (loader) return true
  report("command", "", "连接当前设备并进入 ESP 下载模式")
  try {
    const port = await props.acquireSerialPort()
    transport = new Transport(port, false)
    const terminal = {
      clean() {},
      write(data) { report("output", "", String(data)) },
      writeLine(data) { report("output", "", `${data}\n`) },
    }
    loader = new ESPLoader({ transport, baudrate: baudRate.value, terminal, debugLogging: false })
    return await loader.main()
  } catch (error) {
    report("error", error.message)
    notifyError(error, "打开烧录设备失败")
    await disconnectLoader()
    return false
  }
}

async function inspectDevice() {
  operation.value = "inspect"
  report("command", "", "读取当前设备信息")
  try {
    const description = await openLoader()
    if (!description) return
    chip.value = description
    deviceInfo.value = await readDeviceInfo(chip.value)
    matchBoardToChip()
    const successMessage = `已读取 ${chip.value} 的设备信息`
    report("success", successMessage)
    notifySuccess(successMessage, "设备信息")
  } catch (error) {
    report("error", error.message)
    notifyError(error, "读取设备信息失败")
  } finally {
    await disconnectLoader()
    operation.value = ""
  }
}

// 释放烧录器对串口的占用；保留最近一次识别出的设备信息供页面查看。
async function disconnectLoader() {
  try {
    await transport?.disconnect().catch(() => {})
  } finally {
    transport = null
    loader = null
    props.releaseSerialPort()
  }
}

// 擦除整片 Flash；二次确认由按钮外层 Popconfirm 统一处理。
async function eraseFlash() {
  operation.value = "erase"
  report("command", "", "擦除整片 Flash")
  try {
    if (!await openLoader()) return
    await loader.eraseFlash()
    report("success", "Flash 擦除完成")
    notifySuccess("Flash 擦除完成", "固件烧录")
  } catch (error) {
    report("error", error.message)
    notifyError(error, "Flash 擦除失败")
  } finally {
    await disconnectLoader()
    operation.value = ""
  }
}

// 按镜像列表和高级参数写入固件并进行校验；确认由 Popconfirm 处理。
async function flashFirmware() {
  if (imageError.value) return
  const summary = images.value.map((image) => `${image.name} → ${image.address}`).join("\n")
  operation.value = "flash"
  progress.value = 0
  report("command", "", `烧录 ${selectedBoard.value.name}\n${summary}`)
  try {
    if (!await openLoader()) return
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
    const successMessage = "固件烧录和校验完成，设备已硬复位"
    report("success", successMessage)
    notifySuccess(successMessage, "固件烧录")
  } catch (error) {
    report("error", error.message)
    notifyError(error, "固件烧录失败")
  } finally {
    await disconnectLoader()
    operation.value = ""
  }
}

onBeforeUnmount(() => disconnectLoader())
</script>

<template>
  <WorkspacePage class="firmware-page" title="固件烧录" description="识别芯片，选择 MicroPython 固件并写入设备。">
    <template #actions>
      <el-space wrap>
        <el-button
          type="primary"
          plain
          :disabled="!serialPortAvailable || !supported || busy"
          :loading="operation === 'inspect'"
          @click="inspectDevice"
        >
          读取设备信息
        </el-button>
        <el-popconfirm
          title="将擦除设备整片 Flash，原有固件和文件均无法恢复。确认继续？"
          confirm-button-text="确认擦除"
          confirm-button-type="danger"
          cancel-button-text="取消"
          width="300"
          @confirm="eraseFlash"
        >
          <template #reference>
            <el-button type="danger" plain :disabled="!serialPortAvailable || !supported || busy" :loading="operation === 'erase'">
              擦除 Flash
            </el-button>
          </template>
        </el-popconfirm>
        <el-popconfirm
          :title="flashConfirmation"
          confirm-button-text="开始烧录"
          confirm-button-type="warning"
          cancel-button-text="取消"
          width="320"
          @confirm="flashFirmware"
        >
          <template #reference>
            <el-button type="primary" :disabled="!serialPortAvailable || !supported || !!imageError || busy" :loading="operation === 'flash'">
              烧录固件
            </el-button>
          </template>
        </el-popconfirm>
      </el-space>
    </template>

    <div class="flash-content">
      <el-alert v-if="!supported" title="当前浏览器不支持 Web Serial，请使用桌面版 Chrome 或 Edge。" type="error" show-icon :closable="false" />
      <el-alert
        v-else-if="!serialPortAvailable"
        title="请先在左侧选择 Web Serial 设备；读取、擦除和烧录都会复用该串口。"
        type="info"
        show-icon
        :closable="false"
      />
      <el-alert
        v-if="chip && !chipMatchesBoard"
        :title="`识别到 ${chip}，与所选 ${selectedBoard.name} 不一致`"
        type="warning"
        show-icon
        :closable="false"
      />

      <el-row :gutter="14" class="flash-grid">
        <el-col :xs="24" :md="7" class="flash-column">
          <el-card class="flash-card" shadow="never" body-class="flash-card-body">
          <template #header>
            <div class="card-title"><strong>芯片与官方固件</strong><span>读取后自动匹配</span></div>
          </template>

          <el-row :gutter="12" align="middle" class="chip-summary">
            <el-col :span="5"><div class="chip-mark">ESP</div></el-col>
            <el-col :span="19" class="chip-summary-copy">
              <strong>{{ chip || (serialPortAvailable ? '当前设备待识别' : '尚未选择设备') }}</strong>
              <span>{{ deviceInfo ? '设备信息读取完成' : '点击“读取设备信息”获取芯片详情' }}</span>
            </el-col>
          </el-row>

          <el-table
            v-if="deviceInfoRows.length"
            :data="deviceInfoRows"
            class="device-info-table"
            size="small"
            border
            :show-header="false"
          >
            <el-table-column prop="label" width="92" />
            <el-table-column prop="value" min-width="150" show-overflow-tooltip />
          </el-table>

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
              <el-link type="primary" :href="downloadUrl" target="_blank" rel="noopener noreferrer">
                {{ downloadUrl }}
              </el-link>
            </div>
          </div>
          </el-card>
        </el-col>

        <el-col :xs="24" :md="10" class="flash-column">
          <el-card class="flash-card firmware-files" shadow="never" body-class="flash-card-body">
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
        </el-col>

        <el-col :xs="24" :md="7" class="flash-column">
          <el-card class="flash-card flash-settings-card" shadow="never" body-class="flash-card-body">
            <template #header><div class="card-title"><strong>烧录参数</strong><span>一般保持默认即可</span></div></template>

            <el-form label-position="left" label-width="88px" class="flash-settings-form">
              <el-form-item label="串口速度">
                <el-select v-model="baudRate" :disabled="busy">
                  <el-option label="115200（兼容性好）" :value="115200" />
                  <el-option label="460800（推荐）" :value="460800" />
                  <el-option label="921600（高速）" :value="921600" />
                </el-select>
              </el-form-item>
              <el-form-item label="写入选项">
                <el-space direction="vertical" alignment="flex-start" :size="4">
                  <el-checkbox v-model="compress" :disabled="busy">压缩传输</el-checkbox>
                  <el-text type="info" size="small">仅压缩传输数据，不改变固件内容；通常更快，异常时可关闭。</el-text>
                  <el-checkbox v-model="eraseAll" :disabled="busy">写入前擦除整片 Flash</el-checkbox>
                </el-space>
              </el-form-item>
              <el-divider content-position="left">高级参数</el-divider>
              <el-alert title="keep 表示保留固件镜像中已有的参数，不强制改写；官方固件建议保持 keep。" type="info" :closable="false" show-icon />
              <el-form-item label="Flash 模式">
                <div class="flash-parameter-field">
                  <el-select v-model="flashMode" :disabled="busy"><el-option v-for="value in ['keep', 'dio', 'qio', 'dout', 'qout']" :key="value" :label="value === 'keep' ? 'keep（保留镜像设置）' : value" :value="value" /></el-select>
                  <el-text type="info" size="small">Flash 数据线工作模式；选错可能导致设备无法启动。</el-text>
                </div>
              </el-form-item>
              <el-form-item label="SPI 频率">
                <div class="flash-parameter-field"><el-select v-model="flashFrequency" :disabled="busy"><el-option v-for="value in ['keep', '80m', '60m', '48m', '40m', '30m', '26m', '20m']" :key="value" :label="value === 'keep' ? 'keep（保留镜像设置）' : value" :value="value" /></el-select><el-text type="info" size="small">Flash 的 SPI 时钟频率；较低频率兼容性更好。</el-text></div>
              </el-form-item>
              <el-form-item label="Flash 容量">
                <div class="flash-parameter-field"><el-select v-model="flashSize" :disabled="busy"><el-option v-for="value in ['keep', 'detect', '2MB', '4MB', '8MB', '16MB', '32MB']" :key="value" :label="value === 'keep' ? 'keep（保留镜像设置）' : value === 'detect' ? 'detect（自动检测）' : value" :value="value" /></el-select><el-text type="info" size="small">写入镜像头中的容量信息；不确定时保持 keep。</el-text></div>
              </el-form-item>
            </el-form>
          </el-card>
        </el-col>
      </el-row>
    </div>

    <el-dialog v-model="settingsVisible" title="烧录参数" width="min(760px, 92vw)" append-to-body>
      <el-form label-position="top">
        <el-row :gutter="14" class="flash-settings">
          <el-col :xs="24" :sm="8">
            <el-form-item label="串口速度">
              <el-select v-model="baudRate" :disabled="!!chip">
                <el-option label="115200" :value="115200" />
                <el-option label="460800（推荐）" :value="460800" />
                <el-option label="921600" :value="921600" />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :xs="24" :sm="16">
            <el-form-item label="写入选项" class="flash-options">
              <div class="flash-option-with-help">
                <el-checkbox v-model="compress">压缩传输</el-checkbox>
                <span>传输前压缩，设备端解压后写入；不会改变固件内容，通常烧录更快，异常时可关闭。</span>
              </div>
              <el-checkbox v-model="eraseAll">写入前擦除整片 Flash</el-checkbox>
            </el-form-item>
          </el-col>
        </el-row>

        <el-divider content-position="left">高级参数</el-divider>
        <el-row :gutter="14" class="flash-settings advanced">
          <el-col :xs="24" :sm="8">
            <el-form-item label="Flash 模式">
              <el-select v-model="flashMode"><el-option v-for="value in ['keep', 'dio', 'qio', 'dout', 'qout']" :key="value" :label="value" :value="value" /></el-select>
            </el-form-item>
          </el-col>
          <el-col :xs="24" :sm="8">
            <el-form-item label="SPI 频率">
              <el-select v-model="flashFrequency"><el-option v-for="value in ['keep', '80m', '60m', '48m', '40m', '30m', '26m', '20m']" :key="value" :label="value" :value="value" /></el-select>
            </el-form-item>
          </el-col>
          <el-col :xs="24" :sm="8">
            <el-form-item label="Flash 容量">
              <el-select v-model="flashSize"><el-option v-for="value in ['keep', 'detect', '2MB', '4MB', '8MB', '16MB', '32MB']" :key="value" :label="value" :value="value" /></el-select>
            </el-form-item>
          </el-col>
        </el-row>
      </el-form>
      <template #footer>
        <el-button type="primary" @click="settingsVisible = false">完成</el-button>
      </template>
    </el-dialog>

    <OperationProgressDialog
      :model-value="progressDialogVisible"
      :title="progressDialogTitle"
      :message="progressDialogMessage"
      :percentage="operation === 'erase' ? 100 : progress"
      :indeterminate="operation === 'erase'"
    >
      <el-descriptions :column="1" border size="small">
        <el-descriptions-item label="设备">{{ chip || '正在识别设备' }}</el-descriptions-item>
        <el-descriptions-item label="串口速度">{{ baudRate }}</el-descriptions-item>
        <el-descriptions-item v-if="operation === 'flash'" label="固件镜像">{{ images.length }} 个 · {{ formatSize(totalImageSize) }}</el-descriptions-item>
      </el-descriptions>
    </OperationProgressDialog>

  </WorkspacePage>
</template>
