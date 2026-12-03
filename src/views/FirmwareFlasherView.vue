<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue"
import { onBeforeRouteLeave } from "vue-router"
import ConfirmDialog from "../components/ConfirmDialog.vue"
import OperationProgressDialog from "../components/OperationProgressDialog.vue"
import WorkspacePage from "../components/WorkspacePage.vue"
import { formatBytes } from "../format.js"
import { preferences } from "../preferences.js"
import {
  DEFAULT_CHIPS,
  EspFlasherClient,
  downloadPresetImages,
  findChipByDescription,
  isChipCompatible,
  isValidHexAddress,
  loadFirmwareCatalog,
  validateFlashImages,
} from "../services/firmware_service.js"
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

const activeMode = ref("preset")
const catalogLoading = ref(false)
const catalogError = ref("")
const catalogGeneratedAt = ref("")
const chips = ref([...DEFAULT_CHIPS])
const firmwares = ref([])
const selectedChipId = ref(DEFAULT_CHIPS[0]?.id || "")
const selectedCategory = ref("all")
const selectedPresetId = ref("")

const customImages = ref([])
const dragDepth = ref(0)
const baudRate = ref(preferences.firmwareBaudRate)
const flashMode = ref(preferences.flashMode)
const flashFrequency = ref(preferences.flashFrequency)
const flashSize = ref(preferences.flashSize)
const eraseAll = ref(preferences.firmwareEraseAll)
const compress = ref(preferences.firmwareCompress)
const verifyChipMatch = ref(true)

const operation = ref("")
const stage = ref("")
const progress = ref(0)
const progressDetail = ref("")
const chip = ref("")
const deviceInfo = ref(null)
const presetConfirmRef = ref(null)

let flasher = null
let downloadAbortController = null

const supported = computed(() => "serial" in navigator)
const busy = computed(() => operation.value !== "")
const dragging = computed(() => dragDepth.value > 0)
const selectedChip = computed(() => chips.value.find((item) => item.id === selectedChipId.value) || chips.value[0] || DEFAULT_CHIPS[0])
const chipFirmwares = computed(() => firmwares.value.filter((item) => item.chip === selectedChip.value.id))
const availableCategories = computed(() => {
  const categories = new Set(chipFirmwares.value.map((item) => item.category || "official"))
  return Array.from(categories)
})
const filteredFirmwares = computed(() => {
  if (selectedCategory.value === "all") return chipFirmwares.value
  return chipFirmwares.value.filter((item) => (item.category || "official") === selectedCategory.value)
})
const selectedPreset = computed(() => (
  filteredFirmwares.value.find((item) => item.id === selectedPresetId.value)
  || chipFirmwares.value.find((item) => item.id === selectedPresetId.value)
  || filteredFirmwares.value[0]
  || null
))

const chipMatchesSelected = computed(() => isChipCompatible(deviceInfo.value || chip.value, selectedChip.value.id, chips.value))
const customValidation = computed(() => validateFlashImages(customImages.value))
const totalCustomImageSize = computed(() => customImages.value.reduce((total, image) => total + image.data.length, 0))
const singleCustomAddressMismatch = computed(() => {
  if (customImages.value.length !== 1) return false
  const current = String(customImages.value[0].address || "").trim().toLowerCase()
  return isValidHexAddress(current) && current !== selectedChip.value.defaultAddress.toLowerCase()
})

const progressDialogVisible = computed(() => (
  operation.value === "flash-custom"
  || operation.value === "flash-preset"
  || operation.value === "download-preset"
))
const progressCancelable = computed(() => stage.value === "download")
const progressDialogTitle = computed(() => {
  if (operation.value === "download-preset") return "拉取预制固件"
  if (operation.value === "flash-preset") return "烧录预制镜像"
  return "烧录固件"
})
const progressDialogPercentage = computed(() => (
  stage.value === "download" || stage.value === "flash" ? progress.value : undefined
))
const progressDialogMessage = computed(() => {
  if (stage.value === "download") {
    return progressDetail.value || `正在从同源镜像库下载并校验固件（${progress.value}%）…`
  }
  if (stage.value === "connect") {
    return "正在连接设备并进入 ESP 下载模式，请保持 USB 连接…"
  }
  if (stage.value === "erase") {
    return "正在擦除整片 Flash，请勿断开设备…"
  }
  if (stage.value === "flash") {
    return progressDetail.value || `正在写入并执行 MD5 校验，总进度 ${progress.value}%…`
  }
  if (stage.value === "reset") {
    return "写入与 MD5 校验完成，正在硬复位设备…"
  }
  return "正在执行操作…"
})

const presetFlashConfirmation = computed(() => {
  if (!selectedPreset.value) return "请先选择预制固件。"
  return `确认向 ${selectedChip.value.name} 下载并烧录「${selectedPreset.value.name} ${selectedPreset.value.version}」${eraseAll.value ? "，并在写入前擦除整片 Flash" : ""}？`
})
const customFlashConfirmation = computed(() => (
  `确认向 ${selectedChip.value.name} 写入 ${customImages.value.length} 个自定义镜像${eraseAll.value ? "，并先擦除整片 Flash" : ""}？`
))

const deviceInfoRows = computed(() => {
  if (!deviceInfo.value) return []
  const info = deviceInfo.value
  const features = Array.isArray(info.features) ? info.features.join("、") : info.features
  return [
    { label: "芯片型号", value: chip.value || info.description || "-" },
    { label: "芯片系列", value: info.family || "-" },
    { label: "芯片版本", value: info.revision === null || info.revision === undefined ? "-" : `Revision ${info.revision}` },
    { label: "Flash 容量", value: info.flashSize || "-" },
    { label: "晶振频率", value: info.crystal === null || info.crystal === undefined ? "-" : `${info.crystal} MHz` },
    { label: "MAC 地址", value: info.mac || "-" },
    { label: "芯片特性", value: features || "-" },
  ]
})

function categoryLabel(category) {
  if (category === "wled") return "WLED"
  if (category === "custom") return "自研固件"
  if (category === "project") return "项目固件"
  return "官方固件"
}

function shortHash(hash) {
  if (!hash) return "-"
  return `${hash.slice(0, 10)}…${hash.slice(-6)}`
}

function selectDefaultPresetForChip() {
  const list = filteredFirmwares.value
  if (!list.length) {
    selectedPresetId.value = ""
    return
  }
  const preferred = list.find((item) => item.recommended && item.available !== false)
    || list.find((item) => item.available !== false)
    || list[0]
  selectedPresetId.value = preferred.id
}

async function fetchCatalog() {
  catalogLoading.value = true
  catalogError.value = ""
  try {
    const data = await loadFirmwareCatalog()
    if (data.chips.length) chips.value = data.chips
    firmwares.value = data.firmwares
    catalogGeneratedAt.value = data.generatedAt || ""
    if (!chips.value.some((item) => item.id === selectedChipId.value)) {
      selectedChipId.value = chips.value[0].id
    }
    selectDefaultPresetForChip()
  } catch (error) {
    catalogError.value = error.message
    report("error", `预制固件目录加载失败：${error.message}`)
  } finally {
    catalogLoading.value = false
  }
}

watch(selectedChipId, () => {
  selectedCategory.value = "all"
  selectDefaultPresetForChip()
})

watch(selectedCategory, () => {
  if (!filteredFirmwares.value.some((item) => item.id === selectedPresetId.value)) {
    selectDefaultPresetForChip()
  }
})

watch(selectedPreset, (preset) => {
  if (!preset) return
  if (typeof preset.flashOptions?.eraseAll === "boolean") {
    eraseAll.value = preset.flashOptions.eraseAll
  }
})

watch(
  () => props.serialPortSelectionId,
  () => {
    chip.value = ""
    deviceInfo.value = null
  },
)

function applyDetectedChip(description, info) {
  chip.value = description
  deviceInfo.value = info
  const matched = findChipByDescription(chips.value, info || description)
  if (matched && matched.id !== selectedChipId.value) {
    selectedChipId.value = matched.id
  }
}

function createFlasher() {
  return new EspFlasherClient({
    onLog: (text) => report("output", "", text),
    onDeviceLost: () => {
      report("error", "串口设备连接意外断开")
    },
  })
}

async function releaseSession() {
  try {
    await flasher?.disconnect()
  } finally {
    flasher = null
    props.releaseSerialPort()
  }
}

async function inspectDevice() {
  operation.value = "inspect"
  stage.value = "connect"
  report("command", "", "读取当前设备芯片与 Flash 信息")
  let acquired = false
  try {
    const port = await props.acquireSerialPort()
    acquired = true
    flasher = createFlasher()
    const result = await flasher.inspect(port, { baudRate: baudRate.value, resetAfter: true })
    applyDetectedChip(result.description, result.info)
    const flashHint = result.info?.flashSize ? `（Flash ${result.info.flashSize}）` : ""
    const successMessage = `已识别 ${result.description}${flashHint}，设备已复位`
    report("success", successMessage)
    notifySuccess(successMessage, "设备信息")
  } catch (error) {
    report("error", error.message)
    notifyError(error, "读取设备信息失败")
  } finally {
    if (acquired) await releaseSession()
    operation.value = ""
    stage.value = ""
  }
}

function cancelActiveOperation() {
  if (downloadAbortController) {
    downloadAbortController.abort()
    downloadAbortController = null
  }
}

async function fetchPresetToMemory(preset) {
  stage.value = "download"
  progress.value = 0
  progressDetail.value = `正在下载 ${preset.name} ${preset.version}…`
  downloadAbortController = new AbortController()
  try {
    return await downloadPresetImages(preset, {
      signal: downloadAbortController.signal,
      onProgress(status) {
        progress.value = status.percent
        const partLabel = status.fileCount > 1 ? `[${status.fileIndex + 1}/${status.fileCount}] ` : ""
        progressDetail.value = `正在下载并校验 ${partLabel}${status.fileName}（${status.percent}%）…`
      },
    })
  } finally {
    downloadAbortController = null
  }
}

async function loadPresetIntoCustom() {
  const preset = selectedPreset.value
  if (!preset || busy.value) return
  operation.value = "download-preset"
  report("command", "", `拉取预制固件到自定义列表：${preset.name} ${preset.version}`)
  try {
    const downloaded = await fetchPresetToMemory(preset)
    customImages.value = downloaded.map((item) => ({
      name: item.name,
      address: item.address,
      data: item.data,
    }))
    flashMode.value = preset.flashOptions?.flashMode || "keep"
    flashFrequency.value = preset.flashOptions?.flashFrequency || "keep"
    flashSize.value = preset.flashOptions?.flashSize || "keep"
    activeMode.value = "custom"
    const successMessage = `已拉取并校验 ${downloaded.length} 个分区镜像，可调整参数后烧录`
    report("success", successMessage)
    notifySuccess(successMessage, "预制镜像")
  } catch (error) {
    if (error.name === "AbortError") {
      report("error", "已中止预制固件下载")
      notifyError("已中止预制固件下载", "预制镜像")
    } else {
      report("error", error.message)
      notifyError(error, "拉取预制固件失败")
    }
  } finally {
    operation.value = ""
    stage.value = ""
    progress.value = 0
    progressDetail.value = ""
  }
}

async function executeFlashImages({ images, modeLabel, flashParams, verifyChipId }) {
  const summary = images.map((image) => `${image.name} → ${String(image.address).trim()}`).join("\n")
  report("command", "", `${modeLabel}\n${summary}`)
  let acquired = false
  try {
    stage.value = "connect"
    progress.value = 0
    progressDetail.value = ""
    const port = await props.acquireSerialPort()
    acquired = true
    flasher = createFlasher()
    await flasher.flashImages(port, {
      images,
      baudRate: baudRate.value,
      flashMode: flashParams.flashMode,
      flashFrequency: flashParams.flashFrequency,
      flashSize: flashParams.flashSize,
      eraseAll: flashParams.eraseAll,
      compress: flashParams.compress,
      verifyChipId,
      onConnected: ({ description, info }) => {
        chip.value = description
        deviceInfo.value = info
      },
      onStage: (nextStage) => {
        stage.value = nextStage
        if (nextStage === "erase") {
          report("command", "", "写入前擦除整片 Flash")
        } else if (nextStage === "flash") {
          progress.value = 0
          progressDetail.value = "正在写入并准备执行 MD5 校验…"
        }
      },
      onProgress: (status) => {
        progress.value = status.overallProgress
        const partPrefix = status.fileCount > 1 ? `[${status.fileIndex + 1}/${status.fileCount}] ` : ""
        progressDetail.value = `正在写入 ${partPrefix}${status.fileName}，总进度 ${status.overallProgress}%…`
      },
    })
    progress.value = 100
    const successMessage = "固件烧录与 MD5 校验完成，设备已硬复位，可点击顶部“连接”进入 REPL"
    report("success", successMessage)
    notifySuccess(successMessage, "固件烧录")
  } finally {
    if (acquired) await releaseSession()
  }
}

async function flashSelectedPreset() {
  const preset = selectedPreset.value
  if (!preset || !preset.available) return
  operation.value = "flash-preset"
  try {
    const images = await fetchPresetToMemory(preset)
    await executeFlashImages({
      images,
      modeLabel: `烧录预制镜像 ${preset.name} ${preset.version} (${selectedChip.value.name})`,
      flashParams: {
        flashMode: preset.flashOptions?.flashMode || "keep",
        flashFrequency: preset.flashOptions?.flashFrequency || "keep",
        flashSize: preset.flashOptions?.flashSize || "keep",
        eraseAll: eraseAll.value,
        compress: compress.value,
      },
      verifyChipId: verifyChipMatch.value ? preset.chip : "",
    })
  } catch (error) {
    if (error.name === "AbortError") {
      report("error", "已中止预制固件下载")
      notifyError("已中止预制固件下载", "固件烧录")
    } else {
      report("error", error.message)
      notifyError(error, "预制镜像烧录失败")
    }
  } finally {
    operation.value = ""
    stage.value = ""
    progress.value = 0
    progressDetail.value = ""
  }
}

async function flashCustomFirmware() {
  if (!customValidation.value.valid) return
  operation.value = "flash-custom"
  try {
    await executeFlashImages({
      images: customImages.value,
      modeLabel: `烧录自定义镜像 (${selectedChip.value.name})`,
      flashParams: {
        flashMode: flashMode.value,
        flashFrequency: flashFrequency.value,
        flashSize: flashSize.value,
        eraseAll: eraseAll.value,
        compress: compress.value,
      },
      verifyChipId: verifyChipMatch.value ? selectedChip.value.id : "",
    })
  } catch (error) {
    report("error", error.message)
    notifyError(error, "固件烧录失败")
  } finally {
    operation.value = ""
    stage.value = ""
    progress.value = 0
    progressDetail.value = ""
  }
}

async function addLocalFiles(files) {
  const selectedFiles = Array.from(files || [])
  if (!selectedFiles.length) return

  const invalidFiles = selectedFiles.filter((file) => !file.name.toLowerCase().endsWith(".bin"))
  if (invalidFiles.length) {
    const errorMessage = `仅支持 .bin 固件文件：${invalidFiles.map((file) => file.name).join("、")}`
    report("error", errorMessage)
    notifyError(errorMessage, "固件文件无效")
    return
  }

  for (const file of selectedFiles) {
    customImages.value.push({
      name: file.name,
      address: selectedChip.value.defaultAddress,
      data: new Uint8Array(await file.arrayBuffer()),
    })
  }
  const successMessage = `已添加 ${selectedFiles.length} 个 .bin 固件文件`
  report("success", successMessage)
  notifySuccess(successMessage, "待烧录固件")
}

async function selectLocalFiles(event) {
  await addLocalFiles(event.target.files)
  event.target.value = ""
}

function handleDragEnter() {
  dragDepth.value += 1
}

function handleDragLeave() {
  dragDepth.value = Math.max(0, dragDepth.value - 1)
}

async function dropLocalFiles(event) {
  dragDepth.value = 0
  await addLocalFiles(event.dataTransfer.files)
}

function removeImage(index) {
  customImages.value.splice(index, 1)
}

function clearImages() {
  customImages.value = []
}

function applyRecommendedAddress() {
  if (customImages.value.length === 1) {
    customImages.value[0].address = selectedChip.value.defaultAddress
  }
}

onBeforeRouteLeave(() => {
  if (busy.value) {
    notifyError("正在执行固件操作，请等待当前操作完成后再切换页面", "固件烧录")
    return false
  }
  return true
})

onMounted(() => {
  fetchCatalog()
})

onBeforeUnmount(() => {
  cancelActiveOperation()
  if (flasher) {
    releaseSession()
  }
})
</script>

<template>
  <WorkspacePage
    class="firmware-page"
    title="固件烧录"
    description="支持预制镜像一键同源下载烧录，或导入本地 .bin 进行自定义多分区烧录。"
  >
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

        <ConfirmDialog
          v-if="activeMode === 'preset'"
          ref="presetConfirmRef"
          title="确认烧录预制镜像"
          :message="presetFlashConfirmation"
          confirm-button-text="下载并烧录"
          confirm-button-type="warning"
          @confirm="flashSelectedPreset"
        >
          <template #reference="{ open }">
            <el-button
              type="primary"
              :disabled="!serialPortAvailable || !supported || !selectedPreset || !selectedPreset.available || busy"
              :loading="operation === 'flash-preset'"
              @click="open"
            >
              下载并烧录
            </el-button>
          </template>
        </ConfirmDialog>

        <ConfirmDialog
          v-else
          title="确认烧录自定义固件"
          :message="customFlashConfirmation"
          confirm-button-text="开始烧录"
          confirm-button-type="warning"
          @confirm="flashCustomFirmware"
        >
          <template #reference="{ open }">
            <el-button
              type="primary"
              :disabled="!serialPortAvailable || !supported || !customValidation.valid || busy"
              :loading="operation === 'flash-custom'"
              @click="open"
            >
              烧录固件
            </el-button>
          </template>
        </ConfirmDialog>
      </el-space>
    </template>

    <div class="flash-content">
      <el-alert
        v-if="!supported"
        title="当前浏览器不支持 Web Serial，请使用桌面版 Chrome 或 Edge。"
        type="error"
        show-icon
        :closable="false"
      />
      <el-alert
        v-else-if="!serialPortAvailable"
        title="请先在顶部选择 Web Serial 设备；读取和烧录都会复用该串口。"
        type="info"
        show-icon
        :closable="false"
      />
      <el-alert
        v-if="chip && !chipMatchesSelected"
        :title="`检测到设备芯片为 ${chip}，与当前所选 ${selectedChip.name} 不一致`"
        type="warning"
        show-icon
        :closable="false"
      />
      <el-alert
        v-if="catalogError && activeMode === 'preset'"
        :title="`预制固件目录暂不可用：${catalogError}`"
        type="warning"
        show-icon
        :closable="false"
      >
        <template #default>
          <el-button link type="primary" size="small" :loading="catalogLoading" @click="fetchCatalog">重新加载目录</el-button>
        </template>
      </el-alert>

      <el-tabs v-model="activeMode" class="firmware-mode-tabs">
        <el-tab-pane label="预制镜像" name="preset">
          <el-row :gutter="14" class="flash-grid">
            <el-col :span="7" class="flash-column">
              <el-card class="flash-card" shadow="never" body-class="flash-card-body">
                <template #header>
                  <div class="card-title"><strong>芯片与快捷选项</strong><span>读取后自动匹配</span></div>
                </template>

                <el-row :gutter="12" align="middle" class="chip-summary">
                  <el-col :span="5"><div class="chip-mark">ESP</div></el-col>
                  <el-col :span="19">
                    <div class="chip-summary-copy">
                      <strong>{{ chip || (serialPortAvailable ? '当前设备待识别' : '尚未选择设备') }}</strong>
                      <span>{{ deviceInfo ? (deviceInfo.flashSize ? `Flash ${deviceInfo.flashSize} · 已识别` : '设备信息读取完成') : '点击右上角“读取设备信息”自动匹配芯片' }}</span>
                    </div>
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
                  <el-table-column prop="label" width="84" />
                  <el-table-column prop="value" min-width="130" show-overflow-tooltip />
                </el-table>

                <el-divider />

                <el-form label-position="top" class="flash-settings-form">
                  <el-form-item label="芯片型号">
                    <el-radio-group v-model="selectedChipId" :disabled="busy" size="small" class="chip-radio-group">
                      <el-radio-button v-for="item in chips" :key="item.id" :value="item.id">
                        {{ item.name }}
                      </el-radio-button>
                    </el-radio-group>
                  </el-form-item>

                  <el-form-item label="烧录速度">
                    <el-radio-group v-model="baudRate" :disabled="busy" size="small">
                      <el-radio-button :value="115200">115200</el-radio-button>
                      <el-radio-button :value="460800">460800</el-radio-button>
                      <el-radio-button :value="921600">921600</el-radio-button>
                    </el-radio-group>
                  </el-form-item>

                  <el-form-item label="烧录保护">
                    <el-space direction="vertical" alignment="flex-start" :size="4">
                      <el-checkbox v-model="eraseAll" :disabled="busy">写入前擦除整片 Flash</el-checkbox>
                      <el-checkbox v-model="verifyChipMatch" :disabled="busy">烧录前校验连接芯片与目标一致</el-checkbox>
                    </el-space>
                  </el-form-item>
                </el-form>
              </el-card>
            </el-col>

            <el-col :span="9" class="flash-column">
              <el-card class="flash-card" shadow="never" body-class="flash-card-body">
                <template #header>
                  <div class="card-title">
                    <strong>{{ selectedChip.name }} 预制固件</strong>
                    <span>{{ filteredFirmwares.length }} 个可选版本</span>
                  </div>
                </template>

                <div v-if="availableCategories.length > 1" class="preset-category-bar">
                  <el-radio-group v-model="selectedCategory" size="small">
                    <el-radio-button value="all">全部</el-radio-button>
                    <el-radio-button v-for="category in availableCategories" :key="category" :value="category">
                      {{ categoryLabel(category) }}
                    </el-radio-button>
                  </el-radio-group>
                </div>

                <div v-if="catalogLoading" class="preset-empty-state">
                  <el-text type="info">正在加载预制固件目录…</el-text>
                </div>
                <el-empty v-else-if="!filteredFirmwares.length" description="当前芯片暂无预制固件，可切换到“自定义镜像”导入本地 .bin" :image-size="72" />
                <div v-else class="preset-list">
                  <button
                    v-for="item in filteredFirmwares"
                    :key="item.id"
                    type="button"
                    :class="['preset-item', { active: selectedPreset?.id === item.id, unavailable: !item.available }]"
                    :disabled="busy"
                    @click="selectedPresetId = item.id"
                  >
                    <div class="preset-item-header">
                      <div class="preset-item-title">
                        <strong>{{ item.name }}</strong>
                        <el-tag size="small" effect="plain">{{ item.version }}</el-tag>
                      </div>
                      <el-space :size="4">
                        <el-tag v-if="item.recommended" size="small" type="success" effect="dark">推荐</el-tag>
                        <el-tag size="small" :type="item.category === 'official' ? 'info' : 'warning'" effect="plain">
                          {{ categoryLabel(item.category) }}
                        </el-tag>
                      </el-space>
                    </div>
                    <p v-if="item.description" class="preset-item-desc">{{ item.description }}</p>
                    <div class="preset-item-meta">
                      <span>偏移 {{ item.parts.map((part) => part.offset).join(" / ") }}</span>
                      <span v-if="item.available">{{ formatBytes(item.totalSize) }}</span>
                      <el-text v-else type="danger" size="small">已禁用（未就绪）</el-text>
                      <span v-if="item.releaseDate">{{ item.releaseDate }}</span>
                    </div>
                  </button>
                </div>
              </el-card>
            </el-col>

            <el-col :span="8" class="flash-column">
              <el-card class="flash-card" shadow="never" body-class="flash-card-body">
                <template #header>
                  <div class="card-title">
                    <strong>镜像详情</strong>
                    <span v-if="selectedPreset">{{ selectedPreset.chipFamily }}</span>
                  </div>
                </template>

                <el-empty v-if="!selectedPreset" description="请在中间列表选择一个预制固件" :image-size="72" />
                <div v-else class="preset-detail">
                  <div class="preset-detail-head">
                    <div class="preset-detail-title">
                      <strong>{{ selectedPreset.name }}</strong>
                      <el-tag size="small" type="primary" effect="plain">{{ selectedPreset.version }}</el-tag>
                    </div>
                    <p v-if="selectedPreset.description">{{ selectedPreset.description }}</p>
                  </div>

                  <el-alert
                    v-if="!selectedPreset.available"
                    :title="selectedPreset.unavailableReason || '当前构建未包含该固件的本地静态文件，该镜像已禁用；可重新同步或通过下方上游链接手动下载。'"
                    type="warning"
                    show-icon
                    :closable="false"
                  />

                  <el-descriptions :column="1" size="small" border class="preset-detail-desc">
                    <el-descriptions-item label="目标芯片">{{ selectedPreset.chipFamily }}</el-descriptions-item>
                    <el-descriptions-item label="镜像大小">{{ selectedPreset.available ? formatBytes(selectedPreset.totalSize) : '-' }}</el-descriptions-item>
                    <el-descriptions-item label="发布日期">{{ selectedPreset.releaseDate || '-' }}</el-descriptions-item>
                    <el-descriptions-item label="写入校验">同源 SHA-256 + 写入后硬件 MD5</el-descriptions-item>
                  </el-descriptions>

                  <div class="preset-section-label">镜像分区清单（{{ selectedPreset.parts.length }} 个）</div>
                  <el-table :data="selectedPreset.parts" size="small" border>
                    <el-table-column prop="fileName" label="文件名" min-width="140" show-overflow-tooltip />
                    <el-table-column prop="offset" label="地址" width="76" />
                    <el-table-column label="大小" width="80">
                      <template #default="scope">{{ scope.row.available ? formatBytes(scope.row.size) : '-' }}</template>
                    </el-table-column>
                    <el-table-column label="SHA-256" width="128">
                      <template #default="scope">
                        <el-tooltip v-if="scope.row.sha256" :content="scope.row.sha256" placement="top">
                          <code class="hash-code">{{ shortHash(scope.row.sha256) }}</code>
                        </el-tooltip>
                        <span v-else>-</span>
                      </template>
                    </el-table-column>
                  </el-table>

                  <div class="preset-source-links">
                    <el-link
                      v-if="selectedPreset.parts.at(-1)?.upstreamUrl"
                      class="official-firmware-link"
                      type="primary"
                      :href="selectedPreset.parts.at(-1).upstreamUrl"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      上游固件地址：{{ selectedPreset.parts.at(-1).upstreamUrl }}
                    </el-link>
                    <el-text v-if="catalogGeneratedAt" type="info" size="small">
                      目录生成时间：{{ catalogGeneratedAt.slice(0, 19).replace('T', ' ') }} UTC
                    </el-text>
                  </div>

                  <div class="preset-detail-actions">
                    <el-button
                      type="primary"
                      :disabled="!serialPortAvailable || !supported || !selectedPreset.available || busy"
                      :loading="operation === 'flash-preset'"
                      @click="presetConfirmRef?.open()"
                    >
                      一键下载并烧录
                    </el-button>
                    <el-button
                      plain
                      :disabled="!selectedPreset.available || busy"
                      :loading="operation === 'download-preset'"
                      @click="loadPresetIntoCustom"
                    >
                      载入到自定义镜像
                    </el-button>
                  </div>
                </div>
              </el-card>
            </el-col>
          </el-row>
        </el-tab-pane>

        <el-tab-pane label="自定义镜像" name="custom">
          <el-row :gutter="14" class="flash-grid">
            <el-col :span="8" class="flash-column">
              <el-card class="flash-card" shadow="never" body-class="flash-card-body">
                <template #header>
                  <div class="card-title"><strong>芯片与目标型号</strong><span>与预制模式共享识别结果</span></div>
                </template>

                <el-row :gutter="12" align="middle" class="chip-summary">
                  <el-col :span="5"><div class="chip-mark">ESP</div></el-col>
                  <el-col :span="19">
                    <div class="chip-summary-copy">
                      <strong>{{ chip || (serialPortAvailable ? '当前设备待识别' : '尚未选择设备') }}</strong>
                      <span>{{ deviceInfo ? '设备信息读取完成' : '点击“读取设备信息”获取芯片详情' }}</span>
                    </div>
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
                  <el-form-item label="目标芯片型号">
                    <el-radio-group v-model="selectedChipId" :disabled="busy" size="small" class="chip-radio-group">
                      <el-radio-button v-for="item in chips" :key="item.id" :value="item.id">
                        {{ item.name }}
                      </el-radio-button>
                    </el-radio-group>
                  </el-form-item>
                </el-form>

                <div class="official-firmware">
                  <div>
                    <strong>{{ selectedChip.name }} 推荐起始地址：{{ selectedChip.defaultAddress }}</strong>
                    <span>导入本地 .bin 时将默认填入此偏移，多分区镜像可在中间表格逐项修改。</span>
                  </div>
                </div>

                <el-alert
                  v-if="singleCustomAddressMismatch"
                  class="address-sync-alert"
                  :title="`当前镜像地址为 ${customImages[0].address}，与 ${selectedChip.name} 推荐地址 ${selectedChip.defaultAddress} 不同`"
                  type="info"
                  show-icon
                  :closable="false"
                >
                  <template #default>
                    <el-button link type="primary" size="small" :disabled="busy" @click="applyRecommendedAddress">
                      同步为 {{ selectedChip.defaultAddress }}
                    </el-button>
                  </template>
                </el-alert>
              </el-card>
            </el-col>

            <el-col :span="8" class="flash-column">
              <el-card class="flash-card firmware-files" shadow="never" body-class="flash-card-body">
                <template #header>
                  <div class="card-title">
                    <strong>待烧录固件</strong>
                    <span v-if="customImages.length">{{ customImages.length }} 个 · {{ formatBytes(totalCustomImageSize) }}</span>
                    <span v-else>支持单固件或多分区镜像</span>
                  </div>
                </template>

                <label
                  :class="['firmware-dropzone', { dragging }]"
                  @dragenter.prevent="handleDragEnter"
                  @dragover.prevent
                  @dragleave.prevent="handleDragLeave"
                  @drop.prevent="dropLocalFiles"
                >
                  <input class="hidden-input" type="file" accept=".bin" multiple :disabled="busy" @change="selectLocalFiles" />
                  <strong>{{ dragging ? '松开以添加固件' : '选择或拖放 .bin 固件' }}</strong>
                  <span>按当前芯片推荐地址 {{ selectedChip.defaultAddress }} 添加，之后可单独修改</span>
                </label>

                <el-table v-if="customImages.length" :data="customImages" class="firmware-table">
                  <el-table-column prop="name" label="文件" min-width="150" show-overflow-tooltip />
                  <el-table-column label="大小" width="88">
                    <template #default="scope">{{ formatBytes(scope.row.data.length) }}</template>
                  </el-table-column>
                  <el-table-column label="烧录地址" width="142">
                    <template #default="scope">
                      <el-input
                        v-model="scope.row.address"
                        :disabled="busy"
                        :class="{ 'is-address-error': !isValidHexAddress(scope.row.address) }"
                      />
                    </template>
                  </el-table-column>
                  <el-table-column width="60">
                    <template #default="scope">
                      <el-button link type="danger" :disabled="busy" @click="removeImage(scope.$index)">移除</el-button>
                    </template>
                  </el-table-column>
                </el-table>

                <div v-if="customImages.length" class="firmware-file-footer">
                  <el-text :type="customValidation.valid ? 'success' : 'danger'">
                    {{ customValidation.error || '固件和地址检查通过' }}
                  </el-text>
                  <el-button link :disabled="busy" @click="clearImages">清空</el-button>
                </div>

                <el-alert
                  v-for="warning in customValidation.warnings"
                  :key="warning"
                  class="address-warning-alert"
                  :title="warning"
                  type="warning"
                  show-icon
                  :closable="false"
                />
              </el-card>
            </el-col>

            <el-col :span="8" class="flash-column">
              <el-card class="flash-card flash-settings-card" shadow="never" body-class="flash-card-body">
                <template #header><div class="card-title"><strong>烧录参数</strong><span>一般保持默认即可</span></div></template>

                <el-form label-position="left" label-width="88px" class="flash-settings-form">
                  <el-form-item label="串口速度">
                    <el-radio-group v-model="baudRate" :disabled="busy" size="small">
                      <el-radio-button :value="115200">115200</el-radio-button>
                      <el-radio-button :value="460800">460800</el-radio-button>
                      <el-radio-button :value="921600">921600</el-radio-button>
                    </el-radio-group>
                  </el-form-item>
                  <el-form-item label="写入选项">
                    <el-space direction="vertical" alignment="flex-start" :size="4">
                      <el-checkbox v-model="compress" :disabled="busy">压缩传输</el-checkbox>
                      <el-text type="info" size="small">仅压缩传输数据，不改变固件内容；通常更快，异常时可关闭。</el-text>
                      <el-checkbox v-model="eraseAll" :disabled="busy">写入前擦除整片 Flash</el-checkbox>
                      <el-checkbox v-model="verifyChipMatch" :disabled="busy">烧录前校验连接芯片与目标一致</el-checkbox>
                    </el-space>
                  </el-form-item>
                  <el-divider content-position="left">高级参数</el-divider>
                  <el-alert title="keep 表示保留固件镜像中已有的参数，不强制改写；官方固件建议保持 keep。" type="info" :closable="false" show-icon />
                  <el-form-item label="Flash 模式">
                    <div class="flash-parameter-field">
                      <el-radio-group v-model="flashMode" :disabled="busy" size="small">
                        <el-radio-button v-for="value in ['keep', 'dio', 'qio', 'dout', 'qout']" :key="value" :value="value">
                          {{ value }}
                        </el-radio-button>
                      </el-radio-group>
                      <el-text type="info" size="small">Flash 数据线工作模式；选错可能导致设备无法启动。</el-text>
                    </div>
                  </el-form-item>
                  <el-form-item label="SPI 频率">
                    <div class="flash-parameter-field">
                      <el-radio-group v-model="flashFrequency" :disabled="busy" size="small">
                        <el-radio-button v-for="value in ['keep', '80m', '60m', '48m', '40m', '30m', '26m', '20m']" :key="value" :value="value">{{ value }}</el-radio-button>
                      </el-radio-group>
                      <el-text type="info" size="small">Flash 的 SPI 时钟频率；较低频率兼容性更好。</el-text>
                    </div>
                  </el-form-item>
                  <el-form-item label="Flash 容量">
                    <div class="flash-parameter-field">
                      <el-radio-group v-model="flashSize" :disabled="busy" size="small">
                        <el-radio-button v-for="value in ['keep', 'detect', '2MB', '4MB', '8MB', '16MB', '32MB']" :key="value" :value="value">{{ value }}</el-radio-button>
                      </el-radio-group>
                      <el-text type="info" size="small">写入镜像头中的容量信息；不确定时保持 keep。</el-text>
                    </div>
                  </el-form-item>
                </el-form>
              </el-card>
            </el-col>
          </el-row>
        </el-tab-pane>
      </el-tabs>
    </div>

    <OperationProgressDialog
      :model-value="progressDialogVisible"
      :title="progressDialogTitle"
      :message="progressDialogMessage"
      :percentage="progressDialogPercentage"
      :cancelable="progressCancelable"
      @cancel="cancelActiveOperation"
    />
  </WorkspacePage>
</template>
