import { ESPLoader, Transport } from "esptool-js"
import firmwareSources from "../../firmware/sources.json" with { type: "json" }
import { runFlashSteps } from "../components/operation_progress.js"

const HEX_ADDRESS_RE = /^0x[0-9a-f]+$/i
const SECTOR_SIZE = 0x1000
const GENERIC_ESP_MODEL_RE = /\b(esp32-?(?:[a-z]\d+)|esp8266|esp32)\b/i

export const DEFAULT_CHIPS = Object.freeze(firmwareSources.chips || [])

// RFC 1321 MD5（纯 JS 零依赖实现），供 esptool-js writeFlash 进行写入后硬件 MD5 校验。
const MD5_SHIFT = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
]
const MD5_K = Array.from({ length: 64 }, (_, index) => Math.floor(Math.abs(Math.sin(index + 1)) * 0x100000000) >>> 0)

export function md5Hex(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  const bitLen = bytes.length * 8
  const paddedLen = (((bytes.length + 8) >> 6) + 1) << 6
  const buffer = new Uint8Array(paddedLen)
  buffer.set(bytes)
  buffer[bytes.length] = 0x80
  const view = new DataView(buffer.buffer)
  view.setUint32(paddedLen - 8, bitLen >>> 0, true)
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true)

  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476
  const words = new Uint32Array(16)

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let index = 0; index < 16; index += 1) {
      words[index] = view.getUint32(offset + index * 4, true)
    }
    let a = a0
    let b = b0
    let c = c0
    let d = d0
    for (let i = 0; i < 64; i += 1) {
      let f
      let g
      if (i < 16) {
        f = (b & c) | (~b & d)
        g = i
      } else if (i < 32) {
        f = (d & b) | (~d & c)
        g = (5 * i + 1) % 16
      } else if (i < 48) {
        f = b ^ c ^ d
        g = (3 * i + 5) % 16
      } else {
        f = c ^ (b | ~d)
        g = (7 * i) % 16
      }
      const sum = (a + f + MD5_K[i] + words[g]) >>> 0
      const shift = MD5_SHIFT[i]
      const rotated = ((sum << shift) | (sum >>> (32 - shift))) >>> 0
      a = d
      d = c
      c = b
      b = (b + rotated) >>> 0
    }
    a0 = (a0 + a) >>> 0
    b0 = (b0 + b) >>> 0
    c0 = (c0 + c) >>> 0
    d0 = (d0 + d) >>> 0
  }

  const out = new Uint8Array(16)
  const outView = new DataView(out.buffer)
  outView.setUint32(0, a0, true)
  outView.setUint32(4, b0, true)
  outView.setUint32(8, c0, true)
  outView.setUint32(12, d0, true)
  return Array.from(out, (byte) => byte.toString(16).padStart(2, "0")).join("")
}

export async function sha256Hex(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

export function isValidHexAddress(address) {
  return HEX_ADDRESS_RE.test(String(address ?? "").trim())
}

export function parseHexAddress(address) {
  const trimmed = String(address ?? "").trim()
  if (!HEX_ADDRESS_RE.test(trimmed)) return null
  return Number.parseInt(trimmed, 16)
}

export function validateFlashImages(images) {
  if (!Array.isArray(images) || !images.length) {
    return { valid: false, error: "请先选择至少一个固件镜像", warnings: [] }
  }

  const ranges = []
  const warnings = []

  for (const image of images) {
    const size = image?.data?.length ?? 0
    if (size <= 0) {
      return { valid: false, error: `${image?.name || "固件"} 文件为空，无法烧录`, warnings }
    }
    const start = parseHexAddress(image.address)
    if (start === null) {
      return { valid: false, error: `${image.name} 的烧录地址格式不正确（示例：0x0 或 0x1000）`, warnings }
    }
    const end = start + size
    if (ranges.some((range) => start < range.end && end > range.start)) {
      return { valid: false, error: `${image.name} 与其他镜像的地址区间重叠`, warnings }
    }
    if (start % SECTOR_SIZE !== 0) {
      warnings.push(`${image.name} 的烧录地址 ${String(image.address).trim()} 未按 4KB（0x1000）对齐`)
    }
    ranges.push({ start, end })
  }

  return { valid: true, error: "", warnings }
}

export function normalizeChipId(value) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "")
}

function chipKeywords(chip) {
  const candidates = [chip.chipFamily, chip.name, chip.id, ...(chip.aliases || [])]
  return [...new Set(candidates.map(normalizeChipId).filter(Boolean))]
}

export function detectChipId(chipInput, chips = DEFAULT_CHIPS) {
  if (!chipInput) return ""
  if (typeof chipInput === "object") {
    if (chipInput.family) return normalizeChipId(chipInput.family)
    if (chipInput.chipId) return normalizeChipId(chipInput.chipId)
    return detectChipId(chipInput.description || "", chips)
  }

  const text = String(chipInput).trim()
  if (!text) return ""

  // 优先依据配置文件（catalog.json / sources.json）中维护的芯片列表按精确词边界匹配（长名优先）。
  const normalizedChips = (chips || [])
    .flatMap((chip) => chipKeywords(chip).map((keyword) => ({ id: normalizeChipId(chip.id), keyword })))
    .sort((left, right) => right.keyword.length - left.keyword.length)
  const compact = normalizeChipId(text)
  const exact = normalizedChips.find((item) => item.keyword === compact)
  if (exact) return exact.id

  const tokenMatch = text.match(GENERIC_ESP_MODEL_RE)
  if (tokenMatch) return normalizeChipId(tokenMatch[1])

  const included = normalizedChips.find((item) => compact.includes(item.keyword))
  return included ? included.id : compact
}

export function findChipByDescription(chips, chipInput) {
  const detectedId = detectChipId(chipInput, chips)
  if (!detectedId) return null
  return (chips || []).find((chip) => normalizeChipId(chip.id) === detectedId || normalizeChipId(chip.chipFamily) === detectedId) || null
}

export function isChipCompatible(detectedChip, targetChipId, chips = DEFAULT_CHIPS) {
  const detectedId = detectChipId(detectedChip, chips)
  const expectedId = normalizeChipId(targetChipId)
  if (!detectedId || !expectedId) return true
  return detectedId === expectedId
}

export function createMultiFileProgressTracker(images) {
  const weights = images.map((image) => Math.max(1, image?.data?.length || 0))
  const totalWeight = weights.reduce((sum, value) => sum + value, 0) || 1
  const ratios = images.map(() => 0)

  return {
    update(fileIndex, written, total) {
      const index = Math.max(0, Math.min(images.length - 1, fileIndex))
      const fileRatio = total > 0 ? Math.max(0, Math.min(1, written / total)) : 0
      ratios[index] = Math.max(ratios[index], fileRatio)
      for (let prev = 0; prev < index; prev += 1) {
        ratios[prev] = 1
      }
      let weightedSum = 0
      for (let i = 0; i < ratios.length; i += 1) {
        weightedSum += ratios[i] * weights[i]
      }
      return {
        fileIndex: index,
        fileCount: images.length,
        fileName: images[index]?.name || `镜像 #${index + 1}`,
        fileProgress: Math.floor(fileRatio * 100),
        overallProgress: Math.min(100, Math.floor((weightedSum / totalWeight) * 100)),
      }
    },
  }
}

export async function loadFirmwareCatalog({ url = "/firmware/catalog.json", fetchImpl = globalThis.fetch } = {}) {
  const response = await fetchImpl(url, { cache: "no-cache" })
  if (!response.ok) {
    throw new Error(`加载预制固件目录失败 (${response.status})`)
  }
  const data = await response.json()
  if (!data || !Array.isArray(data.chips) || !Array.isArray(data.firmwares)) {
    throw new Error("预制固件目录格式无效")
  }
  return data
}

async function readResponseBytes(response, onChunk) {
  if (!response.body || typeof response.body.getReader !== "function") {
    const bytes = new Uint8Array(await response.arrayBuffer())
    onChunk(bytes.byteLength)
    return bytes
  }
  const reader = response.body.getReader()
  const chunks = []
  let received = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (value?.byteLength) {
        chunks.push(value)
        received += value.byteLength
        onChunk(value.byteLength)
      }
    }
  } finally {
    reader.releaseLock()
  }
  const merged = new Uint8Array(received)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}

export async function downloadPresetImages(firmware, { fetchImpl = globalThis.fetch, onProgress, signal } = {}) {
  const parts = Array.isArray(firmware?.parts) ? firmware.parts : []
  if (!parts.length) throw new Error("预制固件缺少镜像分区配置")
  if (firmware.available === false) {
    throw new Error("该预制固件尚未同步到本地静态目录，请重新执行构建同步或使用上游链接手动下载")
  }

  const expectedTotal = parts.reduce((sum, part) => sum + (Number(part.size) || 0), 0)
  let receivedTotal = 0
  const images = []

  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]
    const response = await fetchImpl(part.path, { signal })
    if (!response.ok) {
      throw new Error(`拉取预制固件失败 (${response.status})：${part.fileName}`)
    }
    const headerLength = Number(response.headers?.get?.("content-length")) || 0
    const effectiveTotal = expectedTotal || headerLength || 0
    const bytes = await readResponseBytes(response, (chunkLength) => {
      receivedTotal += chunkLength
      onProgress?.({
        fileIndex: index,
        fileCount: parts.length,
        fileName: part.fileName,
        received: receivedTotal,
        total: effectiveTotal,
        percent: effectiveTotal > 0 ? Math.min(99, Math.floor((receivedTotal * 100) / effectiveTotal)) : 0,
      })
    })
    if (!bytes.byteLength) {
      throw new Error(`预制固件文件内容为空：${part.fileName}`)
    }
    const actualSha256 = await sha256Hex(bytes)
    if (part.sha256 && actualSha256 !== part.sha256.toLowerCase()) {
      throw new Error(`固件校验失败（${part.fileName}）：SHA-256 不一致`)
    }
    images.push({
      name: part.fileName,
      address: part.offset,
      data: bytes,
      size: bytes.byteLength,
      sha256: actualSha256,
    })
  }

  onProgress?.({
    fileIndex: parts.length - 1,
    fileCount: parts.length,
    fileName: parts.at(-1)?.fileName || "",
    received: receivedTotal,
    total: receivedTotal || expectedTotal,
    percent: 100,
  })
  return images
}

export async function readLoaderDeviceInfo(loader, description) {
  const target = loader?.chip
  if (!target) return null
  const safely = async (reader) => {
    try {
      return await reader()
    } catch {
      return null
    }
  }
  const flashSize = typeof loader.detectFlashSize === "function"
    ? await safely(() => loader.detectFlashSize())
    : null
  return {
    description,
    chipId: detectChipId({ family: target.CHIP_NAME, description }),
    family: target.CHIP_NAME || "ESP",
    revision: target.getChipRevision ? await safely(() => target.getChipRevision(loader)) : null,
    flashSize: flashSize || null,
    features: await safely(() => target.getChipFeatures(loader)),
    crystal: await safely(() => target.getCrystalFreq(loader)),
    mac: await safely(() => target.readMac(loader)),
  }
}

export class EspFlasherClient {
  constructor({ onLog, onDeviceLost } = {}) {
    this.onLog = onLog || (() => {})
    this.onDeviceLost = onDeviceLost || null
    this.transport = null
    this.loader = null
  }

  async open(port, { baudRate = 460800 } = {}) {
    if (this.loader) return this.loader.chip?.CHIP_NAME || ""
    this.transport = new Transport(port, false)
    if (this.onDeviceLost && typeof this.transport.setDeviceLostCallback === "function") {
      this.transport.setDeviceLostCallback(() => this.onDeviceLost())
    }
    const terminal = {
      clean() {},
      write: (data) => this.onLog(String(data)),
      writeLine: (data) => this.onLog(`${data}\n`),
    }
    this.loader = new ESPLoader({
      transport: this.transport,
      baudrate: baudRate,
      terminal,
      debugLogging: false,
    })
    return await this.loader.main()
  }

  async inspect(port, options = {}) {
    const description = await this.open(port, options)
    const info = await readLoaderDeviceInfo(this.loader, description)
    // 读取完成后主动硬复位，避免芯片停留在 ROM 下载模式导致后续无法进入 REPL。
    if (options.resetAfter !== false) {
      await this.loader.after("hard_reset").catch(() => {})
    }
    return { description, info }
  }

  async flashImages(port, {
    images,
    baudRate = 460800,
    flashMode = "keep",
    flashFrequency = "keep",
    flashSize = "keep",
    eraseAll = true,
    compress = true,
    verifyChipId = "",
    onConnected,
    onStage,
    onProgress,
  }) {
    const description = await this.open(port, { baudRate })
    const info = await readLoaderDeviceInfo(this.loader, description)
    onConnected?.({ description, info })

    if (verifyChipId && !isChipCompatible(info || description, verifyChipId)) {
      throw new Error(`已连接芯片为 ${description}，与目标固件芯片不匹配，已中止烧录`)
    }

    const tracker = createMultiFileProgressTracker(images)
    await runFlashSteps(
      eraseAll,
      async () => {
        onStage?.("erase")
        await this.loader.eraseFlash()
      },
      async () => {
        onStage?.("flash")
        await this.loader.writeFlash({
          fileArray: images.map((image) => ({
            data: image.data,
            address: parseHexAddress(image.address),
          })),
          flashMode,
          flashFreq: flashFrequency,
          flashSize,
          eraseAll: false,
          compress,
          calculateMD5Hash: md5Hex,
          reportProgress(fileIndex, written, total) {
            onProgress?.(tracker.update(fileIndex, written, total))
          },
        })
      },
    )

    onStage?.("reset")
    await this.loader.after("hard_reset")
    return { description, info }
  }

  async disconnect() {
    const transport = this.transport
    this.transport = null
    this.loader = null
    await transport?.disconnect().catch(() => {})
  }
}
