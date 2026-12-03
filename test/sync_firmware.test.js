import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { normalizeSourceConfig, sha256Buffer, syncFirmwareCatalog } from "../scripts/sync_firmware.mjs"

test("normalizeSourceConfig 支持单文件简写与多分区配置并校验非法输入", () => {
  const normalized = normalizeSourceConfig({
    chips: [
      { id: "esp32c3", name: "ESP32-C3", defaultAddress: "0x0" },
      { id: "esp32", name: "ESP32", defaultAddress: "0x1000" },
    ],
    firmwares: [
      {
        id: "c3-single",
        chip: "esp32c3",
        name: "MicroPython",
        version: "v1.28.0",
        offset: "0x0",
        url: "https://example.com/firmware/c3.bin",
      },
      {
        id: "esp32-multi",
        chip: "esp32",
        name: "Custom Multi",
        version: "v1.0.0",
        parts: [
          { offset: "0x1000", url: "https://example.com/bootloader.bin" },
          { offset: "0x10000", url: "https://example.com/app.bin" },
        ],
      },
    ],
  })

  assert.equal(normalized.firmwares.length, 2)
  assert.equal(normalized.firmwares[0].parts[0].fileName, "c3.bin")
  assert.equal(normalized.firmwares[1].parts.length, 2)
  assert.equal(normalized.firmwares[1].parts[1].offsetNumber, 0x10000)

  assert.throws(() => normalizeSourceConfig({
    chips: [{ id: "esp32c3", name: "ESP32-C3" }],
    firmwares: [{ id: "bad", chip: "unknown", url: "https://example.com/a.bin" }],
  }), /未定义的芯片/)

  assert.throws(() => normalizeSourceConfig({
    chips: [{ id: "esp32c3", name: "ESP32-C3" }],
    firmwares: [{ id: "../escape", chip: "esp32c3", url: "https://example.com/a.bin" }],
  }), /非法路径字符/)
})

test("syncFirmwareCatalog 下载镜像、生成同源 catalog 并支持本地缓存与已有镜像复用", async () => {
  const workDir = await mkdtemp(path.join(os.tmpdir(), "mpy-sync-test-"))
  try {
    const payloadA = Buffer.from([0xe9, 0x02, 0x00, 0x10, 0x55, 0xaa, 0x11, 0x22])
    const payloadB = Buffer.from([0xe9, 0x03, 0x01, 0x20, 0x33, 0x44])
    const shaA = sha256Buffer(payloadA)

    const sourcePath = path.join(workDir, "sources.json")
    const outputDir = path.join(workDir, "public", "firmware")
    const cacheMetaPath = path.join(workDir, ".cache", "firmware-sync.json")

    await writeFile(sourcePath, JSON.stringify({
      chips: [{ id: "esp32c3", name: "ESP32-C3", chipFamily: "ESP32-C3", defaultAddress: "0x0" }],
      firmwares: [
        {
          id: "c3-demo",
          chip: "esp32c3",
          name: "Demo FW",
          version: "v1.0.0",
          recommended: true,
          parts: [
            { offset: "0x0", url: "https://cdn.example.com/boot.bin", sha256: shaA },
            { offset: "0x10000", url: "https://cdn.example.com/app.bin" },
          ],
        },
      ],
    }))

    let fetchCalls = 0
    const mockFetch = async (url) => {
      fetchCalls += 1
      const body = url.endsWith("boot.bin") ? payloadA : payloadB
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        headers: new Headers({ etag: '"v1"' }),
        async arrayBuffer() {
          return body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)
        },
      }
    }

    const first = await syncFirmwareCatalog({
      sourcePath,
      outputDir,
      cacheMetaPath,
      fetchImpl: mockFetch,
      logger: { log() {} },
    })

    assert.equal(fetchCalls, 2)
    assert.equal(first.stats.downloaded, 2)
    assert.equal(first.stats.cached, 0)

    const catalog = JSON.parse(await readFile(path.join(outputDir, "catalog.json"), "utf8"))
    assert.equal(catalog.firmwares[0].available, true)
    assert.equal(catalog.firmwares[0].totalSize, payloadA.length + payloadB.length)
    assert.equal(catalog.firmwares[0].parts[0].path, "/static/firmware/images/esp32c3/c3-demo/boot.bin")
    assert.equal(catalog.firmwares[0].parts[0].sha256, shaA)
    assert.equal(catalog.firmwares[0].manifestPath, undefined)

    // 二次运行应完全命中缓存，不发起任何网络请求且不改写 generatedAt
    const second = await syncFirmwareCatalog({
      sourcePath,
      outputDir,
      cacheMetaPath,
      fetchImpl: async () => {
        throw new Error("should not fetch when cached")
      },
      logger: { log() {} },
    })

    assert.equal(second.stats.downloaded, 0)
    assert.equal(second.stats.cached, 2)
    assert.equal(second.catalog.generatedAt, catalog.generatedAt)

    // 删除 .cache 元数据（模拟全新 git clone / Docker 构建），仅凭仓库已有 catalog.json 和 .bin 也应直接复用不重下
    await rm(cacheMetaPath, { force: true })
    const third = await syncFirmwareCatalog({
      sourcePath,
      outputDir,
      cacheMetaPath,
      fetchImpl: async () => {
        throw new Error("should not fetch when committed binaries match catalog.json")
      },
      logger: { log() {} },
    })
    assert.equal(third.stats.downloaded, 0)
    assert.equal(third.stats.cached, 2)
    assert.equal(third.catalog.generatedAt, catalog.generatedAt)

    // 移除固件项后重新同步应清理旧缓存文件
    await writeFile(sourcePath, JSON.stringify({
      chips: [{ id: "esp32c3", name: "ESP32-C3", chipFamily: "ESP32-C3", defaultAddress: "0x0" }],
      firmwares: [],
    }))
    await syncFirmwareCatalog({
      sourcePath,
      outputDir,
      cacheMetaPath,
      fetchImpl: mockFetch,
      logger: { log() {} },
    })
    await assert.rejects(() => stat(path.join(outputDir, "images", "esp32c3", "c3-demo", "boot.bin")))
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
})

test("syncFirmwareCatalog 离线跳过模式不发请求并标记缺失固件不可用", async () => {
  const workDir = await mkdtemp(path.join(os.tmpdir(), "mpy-sync-offline-"))
  try {
    const sourcePath = path.join(workDir, "sources.json")
    const outputDir = path.join(workDir, "public", "firmware")
    const cacheMetaPath = path.join(workDir, ".cache", "firmware-sync.json")

    await writeFile(sourcePath, JSON.stringify({
      chips: [{ id: "esp32s3", name: "ESP32-S3", defaultAddress: "0x0" }],
      firmwares: [
        { id: "s3-offline", chip: "esp32s3", name: "Offline FW", version: "v1.0.0", url: "https://example.com/s3.bin" },
      ],
    }))

    const result = await syncFirmwareCatalog({
      sourcePath,
      outputDir,
      cacheMetaPath,
      skipDownload: true,
      fetchImpl: async () => {
        throw new Error("should not call fetch in offline skip mode")
      },
      logger: { log() {} },
    })

    assert.equal(result.stats.skippedMissing, 1)
    assert.equal(result.catalog.firmwares[0].available, false)
    assert.equal(result.catalog.firmwares[0].totalSize, 0)
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
})

test("syncFirmwareCatalog 支持多 URL 依次回退，并在全部失败时禁用该镜像而不阻塞其他固件", async () => {
  const workDir = await mkdtemp(path.join(os.tmpdir(), "mpy-sync-fallback-"))
  try {
    const okPayload = Buffer.from([0xe9, 0x01, 0x02, 0x03, 0x04])
    const sourcePath = path.join(workDir, "sources.json")
    const outputDir = path.join(workDir, "public", "firmware")
    const cacheMetaPath = path.join(workDir, ".cache", "firmware-sync.json")

    await writeFile(sourcePath, JSON.stringify({
      chips: [{ id: "esp32c3", name: "ESP32-C3", defaultAddress: "0x0" }],
      firmwares: [
        {
          id: "fallback-ok",
          chip: "esp32c3",
          name: "Fallback OK",
          version: "v1.0.0",
          urls: [
            "https://cdn-down.example.com/fw.bin",
            "https://cdn-ok.example.com/fw.bin",
          ],
        },
        {
          id: "all-failed",
          chip: "esp32c3",
          name: "All Failed",
          version: "v1.0.0",
          urls: [
            "https://cdn-down-1.example.com/bad.bin",
            "https://cdn-down-2.example.com/bad.bin",
          ],
        },
      ],
    }))

    const attempted = []
    const result = await syncFirmwareCatalog({
      sourcePath,
      outputDir,
      cacheMetaPath,
      fetchImpl: async (url) => {
        attempted.push(url)
        if (url === "https://cdn-ok.example.com/fw.bin") {
          return {
            ok: true,
            status: 200,
            statusText: "OK",
            headers: new Headers(),
            async arrayBuffer() {
              return okPayload.buffer.slice(okPayload.byteOffset, okPayload.byteOffset + okPayload.byteLength)
            },
          }
        }
        return { ok: false, status: 502, statusText: "Bad Gateway", headers: new Headers() }
      },
      logger: { log() {}, warn() {} },
    })

    assert.deepEqual(attempted, [
      "https://cdn-down.example.com/fw.bin",
      "https://cdn-ok.example.com/fw.bin",
      "https://cdn-down-1.example.com/bad.bin",
      "https://cdn-down-2.example.com/bad.bin",
    ])
    assert.equal(result.stats.downloaded, 1)
    assert.equal(result.stats.failed, 1)

    const okItem = result.catalog.firmwares.find((item) => item.id === "fallback-ok")
    const failedItem = result.catalog.firmwares.find((item) => item.id === "all-failed")
    assert.equal(okItem.available, true)
    assert.equal(okItem.totalSize, okPayload.length)
    assert.equal(okItem.parts[0].upstreamUrl, undefined)
    assert.equal(failedItem.available, false)
    assert.equal(failedItem.totalSize, 0)
    assert.equal(failedItem.unavailableReason, undefined)
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
})

test("syncFirmwareCatalog 严格模式在期望 sha256 不匹配时拒绝保存", async () => {
  const workDir = await mkdtemp(path.join(os.tmpdir(), "mpy-sync-hash-"))
  try {
    const sourcePath = path.join(workDir, "sources.json")
    const outputDir = path.join(workDir, "public", "firmware")
    const cacheMetaPath = path.join(workDir, ".cache", "firmware-sync.json")

    await writeFile(sourcePath, JSON.stringify({
      chips: [{ id: "esp32c3", name: "ESP32-C3", defaultAddress: "0x0" }],
      firmwares: [
        {
          id: "bad-hash",
          chip: "esp32c3",
          name: "Tampered FW",
          version: "v1.0.0",
          url: "https://example.com/tampered.bin",
          sha256: "0".repeat(64),
        },
      ],
    }))

    await assert.rejects(
      () => syncFirmwareCatalog({
        sourcePath,
        outputDir,
        cacheMetaPath,
        strict: true,
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          statusText: "OK",
          headers: new Headers(),
          async arrayBuffer() {
            return new Uint8Array([1, 2, 3, 4]).buffer
          },
        }),
        logger: { log() {}, warn() {} },
      }),
      /所有下载地址均失败/,
    )
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
})
