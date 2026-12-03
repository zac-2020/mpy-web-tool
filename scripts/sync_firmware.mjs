import { createHash } from "node:crypto"
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const HEX_ADDRESS_RE = /^0x[0-9a-f]+$/i
const SHA256_RE = /^[0-9a-f]{64}$/i
const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._-]+$/
const DEFAULT_TIMEOUT_MS = 30000

export function parseOffset(offset) {
  if (typeof offset === "number" && Number.isInteger(offset) && offset >= 0) {
    return { hex: `0x${offset.toString(16)}`, value: offset }
  }
  const text = String(offset ?? "").trim()
  if (!HEX_ADDRESS_RE.test(text)) {
    throw new Error(`烧录地址格式无效：${offset}`)
  }
  const value = Number.parseInt(text, 16)
  return { hex: `0x${value.toString(16)}`, value }
}

function assertSafeSegment(value, label) {
  if (typeof value !== "string" || !SAFE_SEGMENT_RE.test(value) || value === "." || value === "..") {
    throw new Error(`${label} 包含非法路径字符：${value}`)
  }
  return value
}

export function deriveFileNameFromUrl(rawUrl) {
  let parsed
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error(`上游固件地址无效：${rawUrl}`)
  }
  const baseName = path.posix.basename(parsed.pathname)
  if (!baseName || !baseName.toLowerCase().endsWith(".bin")) {
    throw new Error(`上游固件文件名必须以 .bin 结尾：${rawUrl}`)
  }
  return assertSafeSegment(baseName, "固件文件名")
}

function normalizePartUrls(part, firmwareId) {
  const rawList = []
  if (Array.isArray(part.urls)) rawList.push(...part.urls)
  if (typeof part.url === "string" && part.url.trim()) rawList.push(part.url)

  const urls = []
  for (const item of rawList) {
    if (typeof item !== "string" || !item.trim()) continue
    const trimmed = item.trim()
    try {
      // 验证 URL 语法
      new URL(trimmed)
    } catch {
      throw new Error(`固件 ${firmwareId} 包含无效下载地址：${trimmed}`)
    }
    if (!urls.includes(trimmed)) urls.push(trimmed)
  }

  if (!urls.length) {
    throw new Error(`固件 ${firmwareId} 缺少上游下载 URL`)
  }
  return urls
}

export function normalizeSourceConfig(rawConfig) {
  if (!rawConfig || typeof rawConfig !== "object") {
    throw new Error("固件源配置必须是 JSON 对象")
  }
  const chips = Array.isArray(rawConfig.chips) ? rawConfig.chips : []
  const firmwares = Array.isArray(rawConfig.firmwares) ? rawConfig.firmwares : []
  if (!chips.length) throw new Error("固件源配置缺少 chips 定义")

  const chipMap = new Map()
  const normalizedChips = chips.map((chip) => {
    const id = assertSafeSegment(String(chip.id || "").toLowerCase(), "芯片 ID")
    const defaultAddress = parseOffset(chip.defaultAddress ?? "0x0").hex
    const normalized = {
      id,
      name: String(chip.name || chip.chipFamily || id),
      chipFamily: String(chip.chipFamily || chip.name || id),
      defaultAddress,
      ...(Array.isArray(chip.aliases) && chip.aliases.length
        ? { aliases: chip.aliases.map((item) => String(item).trim()).filter(Boolean) }
        : {}),
    }
    if (chipMap.has(id)) throw new Error(`存在重复的芯片 ID：${id}`)
    chipMap.set(id, normalized)
    return normalized
  })

  const firmwareIds = new Set()
  const normalizedFirmwares = firmwares.map((entry) => {
    const id = assertSafeSegment(String(entry.id || ""), "固件 ID")
    if (firmwareIds.has(id)) throw new Error(`存在重复的固件 ID：${id}`)
    firmwareIds.add(id)

    const chipId = String(entry.chip || "").toLowerCase()
    const chip = chipMap.get(chipId)
    if (!chip) throw new Error(`固件 ${id} 引用了未定义的芯片：${entry.chip}`)

    const rawParts = Array.isArray(entry.parts) && entry.parts.length
      ? entry.parts
      : [{
          offset: entry.offset ?? chip.defaultAddress,
          url: entry.url,
          urls: entry.urls,
          fileName: entry.fileName,
          sha256: entry.sha256,
        }]

    const parts = rawParts.map((part) => {
      const urls = normalizePartUrls(part, id)
      const offset = parseOffset(part.offset ?? chip.defaultAddress)
      const fileName = part.fileName ? assertSafeSegment(part.fileName, "固件文件名") : deriveFileNameFromUrl(urls[0])
      const expectedSha256 = part.sha256 ? String(part.sha256).trim().toLowerCase() : null
      if (expectedSha256 && !SHA256_RE.test(expectedSha256)) {
        throw new Error(`固件 ${id} 的 sha256 格式无效：${part.sha256}`)
      }
      return {
        offset: offset.hex,
        offsetNumber: offset.value,
        url: urls[0],
        urls,
        upstreamUrl: urls.at(-1),
        fileName,
        expectedSha256,
      }
    })

    return {
      id,
      chip: chip.id,
      chipFamily: chip.chipFamily,
      name: String(entry.name || id),
      version: String(entry.version || "latest"),
      category: String(entry.category || "official"),
      recommended: Boolean(entry.recommended),
      releaseDate: entry.releaseDate ? String(entry.releaseDate) : "",
      description: entry.description ? String(entry.description) : "",
      flashOptions: {
        eraseAll: entry.flashOptions?.eraseAll !== false,
        flashMode: entry.flashOptions?.flashMode || "keep",
        flashFrequency: entry.flashOptions?.flashFrequency || "keep",
        flashSize: entry.flashOptions?.flashSize || "keep",
      },
      parts,
    }
  })

  return {
    schemaVersion: Number(rawConfig.schemaVersion || 1),
    chips: normalizedChips,
    firmwares: normalizedFirmwares,
  }
}

export function sha256Buffer(buffer) {
  return createHash("sha256").update(buffer).digest("hex")
}

async function readExistingFileMeta(filePath) {
  try {
    const info = await stat(filePath)
    if (!info.isFile()) return null
    const buffer = await readFile(filePath)
    return { size: buffer.byteLength, sha256: sha256Buffer(buffer) }
  } catch {
    return null
  }
}

async function readJsonFile(filePath, fallback = {}) {
  try {
    const raw = await readFile(filePath, "utf8")
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === "object" ? parsed : fallback
  } catch {
    return fallback
  }
}

function indexPreviousCatalogParts(previousCatalog) {
  const index = new Map()
  const list = Array.isArray(previousCatalog?.firmwares) ? previousCatalog.firmwares : []
  for (const fw of list) {
    const parts = Array.isArray(fw?.parts) ? fw.parts : []
    for (const part of parts) {
      if (!part?.available || !part?.sha256 || !part?.fileName) continue
      const key = path.posix.join("images", String(fw.chip || ""), String(fw.id || ""), String(part.fileName))
      index.set(key, {
        upstreamUrl: part.upstreamUrl || "",
        size: Number(part.size) || 0,
        sha256: String(part.sha256).toLowerCase(),
      })
    }
  }
  return index
}

async function writeFileIfChanged(filePath, content) {
  try {
    const current = await readFile(filePath, "utf8")
    if (current === content) return false
  } catch {
    // 文件尚不存在，直接写入
  }
  await writeFile(filePath, content, "utf8")
  return true
}

async function downloadBinary(url, fetchImpl, timeoutMs) {
  const signal = timeoutMs > 0 && typeof AbortSignal?.timeout === "function"
    ? AbortSignal.timeout(timeoutMs)
    : undefined
  const response = await fetchImpl(url, { redirect: "follow", signal })
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText || ""}`.trim())
  }
  const buffer = Buffer.from(await response.arrayBuffer())
  if (!buffer.byteLength) {
    throw new Error("返回空文件")
  }
  return {
    buffer,
    etag: response.headers?.get?.("etag") || null,
    lastModified: response.headers?.get?.("last-modified") || null,
  }
}

async function downloadFromMirrors(part, { firmwareId, fetchImpl, timeoutMs, logger }) {
  const errors = []
  for (let index = 0; index < part.urls.length; index += 1) {
    const candidateUrl = part.urls[index]
    try {
      logger.log?.(`[firmware] 正在下载 (${index + 1}/${part.urls.length}): ${candidateUrl}`)
      const downloaded = await downloadBinary(candidateUrl, fetchImpl, timeoutMs)
      const actualSha256 = sha256Buffer(downloaded.buffer)
      if (part.expectedSha256 && actualSha256 !== part.expectedSha256) {
        throw new Error(`SHA-256 校验失败（期望 ${part.expectedSha256}，实际 ${actualSha256}）`)
      }
      return {
        ...downloaded,
        sha256: actualSha256,
        resolvedUrl: candidateUrl,
      }
    } catch (error) {
      const reason = error?.message || String(error)
      errors.push(`${candidateUrl} -> ${reason}`)
      logger.warn?.(`[firmware] 镜像源失败 (${firmwareId}/${part.fileName}): ${candidateUrl} (${reason})`)
    }
  }
  throw new Error(`所有下载地址均失败 (${errors.length} 个源)：${errors[0]}`)
}

function buildPublicPath(publicBasePath, ...segments) {
  const normalizedBase = `/${String(publicBasePath || "/static/firmware").replace(/^\/+|\/+$/g, "")}`
  return `${normalizedBase}/${segments.map((segment) => encodeURIComponent(segment)).join("/")}`
}

function isCacheRecordMatchingPart(cachedRecord, existing, part) {
  if (!cachedRecord || !existing) return false
  if (cachedRecord.sha256 !== existing.sha256 || cachedRecord.size !== existing.size) return false
  const knownSourceUrl = cachedRecord.resolvedUrl || cachedRecord.upstreamUrl
  return Boolean(knownSourceUrl && part.urls.includes(knownSourceUrl))
}

export async function syncFirmwareCatalog({
  sourcePath,
  outputDir,
  cacheMetaPath = path.join(path.dirname(outputDir), ".firmware-cache-meta.json"),
  publicBasePath = "/static/firmware",
  skipDownload = false,
  force = false,
  strict = false,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  logger = console,
}) {
  const rawConfig = JSON.parse(await readFile(sourcePath, "utf8"))
  const config = normalizeSourceConfig(rawConfig)

  await mkdir(outputDir, { recursive: true })
  await mkdir(path.dirname(cacheMetaPath), { recursive: true })

  const catalogPath = path.join(outputDir, "catalog.json")
  const previousCache = await readJsonFile(cacheMetaPath, {})
  const previousCatalog = await readJsonFile(catalogPath, null)
  const previousCatalogParts = indexPreviousCatalogParts(previousCatalog)
  const nextCache = {}

  const stats = { downloaded: 0, cached: 0, skippedMissing: 0, failed: 0 }
  const catalogFirmwares = []

  for (const firmware of config.firmwares) {
    const catalogParts = []
    let available = true
    let unavailableReason = ""

    for (const part of firmware.parts) {
      const relativeKey = path.posix.join("images", firmware.chip, firmware.id, part.fileName)
      const targetPath = path.join(outputDir, "images", firmware.chip, firmware.id, part.fileName)
      await mkdir(path.dirname(targetPath), { recursive: true })

      const existing = await readExistingFileMeta(targetPath)
      const cachedRecord = previousCache[relativeKey]
      const catalogRecord = previousCatalogParts.get(relativeKey)

      let resolved = null
      if (!force && existing && existing.size > 0) {
        if (!part.expectedSha256 || existing.sha256 === part.expectedSha256) {
          resolved = {
            ...existing,
            resolvedUrl: cachedRecord?.resolvedUrl || catalogRecord?.upstreamUrl || part.url,
            etag: cachedRecord?.etag ?? null,
            lastModified: cachedRecord?.lastModified ?? null,
            source: cachedRecord ? "cache" : "local",
          }
        }
      }

      if (resolved) {
        stats.cached += 1
        const label = resolved.source === "local" ? "复用已有镜像文件" : "复用本地缓存"
        logger.log?.(`[firmware] ${label}: ${relativeKey} (${resolved.size} B)`)
      } else if (skipDownload) {
        available = false
        stats.skippedMissing += 1
        logger.log?.(`[firmware] 离线跳过（本地不存在）: ${relativeKey}`)
      } else {
        if (typeof fetchImpl !== "function") {
          const message = "当前 Node 环境不支持 fetch，无法下载固件"
          if (strict) throw new Error(message)
          available = false
          stats.failed += 1
        } else {
          try {
            const downloaded = await downloadFromMirrors(part, {
              firmwareId: firmware.id,
              fetchImpl,
              timeoutMs,
              logger,
            })
            const tempPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`
            await writeFile(tempPath, downloaded.buffer)
            await rename(tempPath, targetPath)
            resolved = {
              size: downloaded.buffer.byteLength,
              sha256: downloaded.sha256,
              resolvedUrl: downloaded.resolvedUrl,
              etag: downloaded.etag,
              lastModified: downloaded.lastModified,
              source: "download",
            }
            stats.downloaded += 1
            logger.log?.(`[firmware] 已保存: ${relativeKey} (${resolved.size} B, sha256=${resolved.sha256.slice(0, 12)}…)`)
          } catch (error) {
            if (strict) throw error
            available = false
            stats.failed += 1
            logger.warn?.(`[firmware] 警告：${firmware.id}/${part.fileName} 拉取失败，已禁用该镜像（不阻塞部署）：${error.message}`)
          }
        }
      }

      if (resolved) {
        nextCache[relativeKey] = {
          upstreamUrl: part.upstreamUrl,
          resolvedUrl: resolved.resolvedUrl || part.url,
          size: resolved.size,
          sha256: resolved.sha256,
          etag: resolved.etag ?? null,
          lastModified: resolved.lastModified ?? null,
          syncedAt: new Date().toISOString(),
        }
      }

      const publicPath = buildPublicPath(publicBasePath, "images", firmware.chip, firmware.id, part.fileName)
      catalogParts.push({
        offset: part.offset,
        offsetNumber: part.offsetNumber,
        fileName: part.fileName,
        path: publicPath,
        size: resolved ? resolved.size : 0,
        sha256: resolved ? resolved.sha256 : (part.expectedSha256 || ""),
        available: Boolean(resolved),
      })
    }

    catalogFirmwares.push({
      id: firmware.id,
      chip: firmware.chip,
      chipFamily: firmware.chipFamily,
      name: firmware.name,
      version: firmware.version,
      category: firmware.category,
      recommended: firmware.recommended,
      releaseDate: firmware.releaseDate,
      description: firmware.description,
      flashOptions: firmware.flashOptions,
      available,
      totalSize: available ? catalogParts.reduce((total, item) => total + item.size, 0) : 0,
      parts: catalogParts,
    })
  }

  const unchangedCatalogPayload = previousCatalog
    && previousCatalog.schemaVersion === config.schemaVersion
    && JSON.stringify(previousCatalog.chips) === JSON.stringify(config.chips)
    && JSON.stringify(previousCatalog.firmwares) === JSON.stringify(catalogFirmwares)

  const catalog = {
    schemaVersion: config.schemaVersion,
    generatedAt: unchangedCatalogPayload && previousCatalog.generatedAt
      ? previousCatalog.generatedAt
      : new Date().toISOString(),
    chips: config.chips,
    firmwares: catalogFirmwares,
  }

  await writeFileIfChanged(catalogPath, `${JSON.stringify(catalog, null, 2)}\n`)
  await writeFile(cacheMetaPath, `${JSON.stringify(nextCache, null, 2)}\n`, "utf8")

  // 清理已移除的旧镜像文件（来自缓存记录或旧 catalog）
  const staleKeys = new Set([...Object.keys(previousCache), ...previousCatalogParts.keys()])
  for (const oldKey of staleKeys) {
    if (!nextCache[oldKey]) {
      const stalePath = path.join(outputDir, ...oldKey.split("/"))
      await rm(stalePath, { force: true }).catch(() => {})
    }
  }

  return { catalog, stats }
}

function isTruthyEnv(value) {
  return ["1", "true", "yes", "on"].includes(String(value || "").trim().toLowerCase())
}

async function runCli() {
  const args = new Set(process.argv.slice(2))
  const scriptDir = path.dirname(fileURLToPath(import.meta.url))
  const rootDir = path.resolve(scriptDir, "..")
  const sourcePath = path.join(rootDir, "firmware", "sources.json")
  const outputDir = path.join(rootDir, "public", "static", "firmware")
  const cacheMetaPath = path.join(rootDir, ".cache", "firmware-sync.json")

  const skipDownload = args.has("--skip-download") || isTruthyEnv(process.env.SKIP_FIRMWARE_SYNC)
  const force = args.has("--force")
  const strict = args.has("--strict") || isTruthyEnv(process.env.STRICT_FIRMWARE_SYNC)
  const parsedTimeout = Number(process.env.FIRMWARE_SYNC_TIMEOUT_MS)
  const timeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : DEFAULT_TIMEOUT_MS

  const { stats } = await syncFirmwareCatalog({
    sourcePath,
    outputDir,
    cacheMetaPath,
    skipDownload,
    force,
    strict,
    timeoutMs,
  })
  console.log(
    `[firmware] 同步完成：新下载 ${stats.downloaded} 个，命中缓存 ${stats.cached} 个`
    + (stats.skippedMissing ? `，离线跳过 ${stats.skippedMissing} 个` : "")
    + (stats.failed ? `，拉取失败已禁用 ${stats.failed} 个分区` : ""),
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli().catch((error) => {
    console.error(`[firmware] 同步失败：${error.message}`)
    process.exitCode = 1
  })
}
