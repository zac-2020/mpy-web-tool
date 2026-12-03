import { createHash } from "node:crypto"
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const HEX_ADDRESS_RE = /^0x[0-9a-f]+$/i
const SHA256_RE = /^[0-9a-f]{64}$/i
const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._-]+$/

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
      : [{ offset: entry.offset ?? chip.defaultAddress, url: entry.url, fileName: entry.fileName, sha256: entry.sha256 }]

    const parts = rawParts.map((part) => {
      if (!part.url || typeof part.url !== "string") {
        throw new Error(`固件 ${id} 缺少上游下载 URL`)
      }
      const offset = parseOffset(part.offset ?? chip.defaultAddress)
      const fileName = part.fileName ? assertSafeSegment(part.fileName, "固件文件名") : deriveFileNameFromUrl(part.url)
      const expectedSha256 = part.sha256 ? String(part.sha256).trim().toLowerCase() : null
      if (expectedSha256 && !SHA256_RE.test(expectedSha256)) {
        throw new Error(`固件 ${id} 的 sha256 格式无效：${part.sha256}`)
      }
      return {
        offset: offset.hex,
        offsetNumber: offset.value,
        url: part.url.trim(),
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

async function readCacheMeta(cacheFilePath) {
  try {
    const raw = await readFile(cacheFilePath, "utf8")
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === "object" ? parsed : {}
  } catch {
    return {}
  }
}

async function downloadBinary(url, fetchImpl) {
  const response = await fetchImpl(url, { redirect: "follow" })
  if (!response.ok) {
    throw new Error(`下载失败 (${response.status} ${response.statusText}): ${url}`)
  }
  const buffer = Buffer.from(await response.arrayBuffer())
  if (!buffer.byteLength) {
    throw new Error(`下载到的固件为空文件：${url}`)
  }
  return {
    buffer,
    etag: response.headers?.get?.("etag") || null,
    lastModified: response.headers?.get?.("last-modified") || null,
  }
}

function buildPublicPath(publicBasePath, ...segments) {
  const normalizedBase = `/${String(publicBasePath || "/firmware").replace(/^\/+|\/+$/g, "")}`
  return `${normalizedBase}/${segments.map((segment) => encodeURIComponent(segment)).join("/")}`
}

export async function syncFirmwareCatalog({
  sourcePath,
  outputDir,
  cacheMetaPath = path.join(path.dirname(outputDir), ".firmware-cache-meta.json"),
  publicBasePath = "/firmware",
  skipDownload = false,
  force = false,
  fetchImpl = globalThis.fetch,
  logger = console,
}) {
  const rawConfig = JSON.parse(await readFile(sourcePath, "utf8"))
  const config = normalizeSourceConfig(rawConfig)

  await mkdir(outputDir, { recursive: true })
  const manifestsDir = path.join(outputDir, "manifests")
  await mkdir(manifestsDir, { recursive: true })
  await mkdir(path.dirname(cacheMetaPath), { recursive: true })

  const previousCache = await readCacheMeta(cacheMetaPath)
  const nextCache = {}

  const stats = { downloaded: 0, cached: 0, skippedMissing: 0 }
  const catalogFirmwares = []

  for (const firmware of config.firmwares) {
    const catalogParts = []
    let available = true

    for (const part of firmware.parts) {
      const relativeKey = path.posix.join("images", firmware.chip, firmware.id, part.fileName)
      const targetPath = path.join(outputDir, "images", firmware.chip, firmware.id, part.fileName)
      await mkdir(path.dirname(targetPath), { recursive: true })

      const existing = await readExistingFileMeta(targetPath)
      const cachedRecord = previousCache[relativeKey]

      let resolved = null
      if (!force && existing) {
        if (part.expectedSha256) {
          if (existing.sha256 === part.expectedSha256) {
            resolved = { ...existing, source: "cache" }
          }
        } else if (skipDownload) {
          resolved = { ...existing, source: "cache" }
        } else if (
          cachedRecord
          && cachedRecord.upstreamUrl === part.url
          && cachedRecord.sha256 === existing.sha256
          && cachedRecord.size === existing.size
        ) {
          resolved = { ...existing, etag: cachedRecord.etag ?? null, lastModified: cachedRecord.lastModified ?? null, source: "cache" }
        }
      }

      if (resolved) {
        stats.cached += 1
        logger.log?.(`[firmware] 复用本地缓存: ${relativeKey} (${resolved.size} B)`)
      } else if (skipDownload) {
        available = false
        stats.skippedMissing += 1
        logger.log?.(`[firmware] 离线跳过（本地不存在）: ${relativeKey}`)
      } else {
        if (typeof fetchImpl !== "function") {
          throw new Error("当前 Node 环境不支持 fetch，无法下载固件")
        }
        logger.log?.(`[firmware] 正在下载: ${part.url}`)
        const downloaded = await downloadBinary(part.url, fetchImpl)
        const actualSha256 = sha256Buffer(downloaded.buffer)
        if (part.expectedSha256 && actualSha256 !== part.expectedSha256) {
          throw new Error(`固件 SHA-256 校验失败 (${firmware.id}/${part.fileName}): 期望 ${part.expectedSha256}，实际 ${actualSha256}`)
        }
        const tempPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`
        await writeFile(tempPath, downloaded.buffer)
        await rename(tempPath, targetPath)
        resolved = {
          size: downloaded.buffer.byteLength,
          sha256: actualSha256,
          etag: downloaded.etag,
          lastModified: downloaded.lastModified,
          source: "download",
        }
        stats.downloaded += 1
        logger.log?.(`[firmware] 已保存: ${relativeKey} (${resolved.size} B, sha256=${resolved.sha256.slice(0, 12)}…)`)
      }

      if (resolved) {
        nextCache[relativeKey] = {
          upstreamUrl: part.url,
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
        upstreamUrl: part.url,
        size: resolved ? resolved.size : 0,
        sha256: resolved ? resolved.sha256 : (part.expectedSha256 || ""),
        available: Boolean(resolved),
      })
    }

    const manifestFileName = `${firmware.id}.json`
    const manifestPath = buildPublicPath(publicBasePath, "manifests", manifestFileName)
    const manifest = {
      name: firmware.name,
      version: firmware.version,
      chipFamily: firmware.chipFamily,
      builds: [
        {
          chipFamily: firmware.chipFamily,
          parts: catalogParts.map((part) => ({
            path: part.path,
            offset: part.offsetNumber,
            offsetHex: part.offset,
            size: part.size,
            sha256: part.sha256,
          })),
        },
      ],
    }
    await writeFile(path.join(manifestsDir, manifestFileName), `${JSON.stringify(manifest, null, 2)}\n`, "utf8")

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
      manifestPath,
      available,
      totalSize: catalogParts.reduce((total, item) => total + item.size, 0),
      parts: catalogParts,
    })
  }

  const catalog = {
    schemaVersion: config.schemaVersion,
    generatedAt: new Date().toISOString(),
    chips: config.chips,
    firmwares: catalogFirmwares,
  }

  await writeFile(path.join(outputDir, "catalog.json"), `${JSON.stringify(catalog, null, 2)}\n`, "utf8")
  await writeFile(cacheMetaPath, `${JSON.stringify(nextCache, null, 2)}\n`, "utf8")

  // 清理已移除的旧缓存记录对应的残留文件（若不在新配置中）
  for (const oldKey of Object.keys(previousCache)) {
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
  const outputDir = path.join(rootDir, "public", "firmware")
  const cacheMetaPath = path.join(rootDir, ".cache", "firmware-sync.json")

  const skipDownload = args.has("--skip-download") || isTruthyEnv(process.env.SKIP_FIRMWARE_SYNC)
  const force = args.has("--force")

  const { stats } = await syncFirmwareCatalog({
    sourcePath,
    outputDir,
    cacheMetaPath,
    skipDownload,
    force,
  })
  console.log(
    `[firmware] 同步完成：新下载 ${stats.downloaded} 个，命中缓存 ${stats.cached} 个`
    + (stats.skippedMissing ? `，离线跳过 ${stats.skippedMissing} 个` : ""),
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli().catch((error) => {
    console.error(`[firmware] 同步失败：${error.message}`)
    process.exitCode = 1
  })
}
