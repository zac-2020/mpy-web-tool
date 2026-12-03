import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import test from "node:test"
import {
  DEFAULT_CHIPS,
  createMultiFileProgressTracker,
  detectChipId,
  downloadPresetImages,
  findChipByDescription,
  isChipCompatible,
  isValidHexAddress,
  md5Hex,
  sha256Hex,
  validateFlashImages,
} from "../src/services/firmware_service.js"

test("md5Hex 与 Node crypto.createHash('md5') 在边界长度下完全一致", () => {
  const samples = [
    new Uint8Array([]),
    new TextEncoder().encode("abc"),
    new TextEncoder().encode("The quick brown fox jumps over the lazy dog"),
    new Uint8Array(55).fill(0x61),
    new Uint8Array(56).fill(0x62),
    new Uint8Array(64).fill(0x63),
    Uint8Array.from({ length: 4099 }, (_, index) => (index * 31) & 0xff),
  ]

  for (const sample of samples) {
    const expected = createHash("md5").update(sample).digest("hex")
    assert.equal(md5Hex(sample), expected)
  }
})

test("detectChipId 与 isChipCompatible 基于芯片配置和 CHIP_NAME 准确识别，不依赖硬编码型号列表", () => {
  assert.equal(detectChipId({ family: "ESP32-C3", description: "ESP32-C3 (QFN32) (revision v0.4)" }), "esp32c3")
  assert.equal(detectChipId({ family: "ESP32-P4", description: "ESP32-P4 (revision v1.0)" }), "esp32p4")
  assert.equal(detectChipId("ESP32-C3 (QFN32) (revision v0.4)"), "esp32c3")
  assert.equal(detectChipId("ESP32-S3 (QFN56)"), "esp32s3")
  assert.equal(detectChipId("ESP32-D0WD-V3 (revision v3.1)"), "esp32")
  assert.equal(detectChipId("ESP32-C6 (QFN40)"), "esp32c6")
  assert.equal(detectChipId("ESP32-S2 (revision v0.0)"), "esp32s2")
  assert.equal(detectChipId("ESP32-P4 (revision v1.0)"), "esp32p4")

  assert.equal(findChipByDescription(DEFAULT_CHIPS, { family: "ESP32-C3", description: "ESP32-C3 (QFN32)" })?.id, "esp32c3")
  assert.equal(findChipByDescription(DEFAULT_CHIPS, { family: "ESP32-P4", description: "ESP32-P4" }), null)
  assert.equal(isChipCompatible({ family: "ESP32-P4" }, "esp32c3", DEFAULT_CHIPS), false)
  assert.equal(isChipCompatible({ family: "ESP32-S3" }, "esp32s3", DEFAULT_CHIPS), true)
  assert.equal(isChipCompatible("", "esp32c3", DEFAULT_CHIPS), true)
})

test("validateFlashImages 检查空列表、空文件、地址格式、区间重叠与 4KB 对齐警告", () => {
  assert.equal(validateFlashImages([]).valid, false)
  assert.equal(validateFlashImages([{ name: "empty.bin", address: "0x0", data: new Uint8Array(0) }]).valid, false)
  assert.equal(isValidHexAddress(" 0x1000 "), true)
  assert.equal(isValidHexAddress("1000"), false)

  const invalidAddr = validateFlashImages([{ name: "a.bin", address: "1000", data: new Uint8Array(16) }])
  assert.equal(invalidAddr.valid, false)

  const overlap = validateFlashImages([
    { name: "a.bin", address: "0x1000", data: new Uint8Array(0x2000) },
    { name: "b.bin", address: "0x2000", data: new Uint8Array(0x1000) },
  ])
  assert.equal(overlap.valid, false)
  assert.match(overlap.error, /重叠/)

  const unaligned = validateFlashImages([
    { name: "boot.bin", address: " 0x1200 ", data: new Uint8Array(0x400) },
  ])
  assert.equal(unaligned.valid, true)
  assert.equal(unaligned.warnings.length, 1)
})

test("createMultiFileProgressTracker 聚合多分区烧录进度且单调递增", () => {
  const tracker = createMultiFileProgressTracker([
    { name: "bootloader.bin", data: new Uint8Array(100) },
    { name: "app.bin", data: new Uint8Array(300) },
  ])

  const p1 = tracker.update(0, 50, 100)
  assert.equal(p1.fileName, "bootloader.bin")
  assert.equal(p1.fileProgress, 50)
  assert.equal(p1.overallProgress, 12)

  const p2 = tracker.update(0, 100, 100)
  assert.equal(p2.overallProgress, 25)

  const p3 = tracker.update(1, 150, 300)
  assert.equal(p3.fileName, "app.bin")
  assert.equal(p3.fileProgress, 50)
  assert.equal(p3.overallProgress, 62)

  const p4 = tracker.update(1, 300, 300)
  assert.equal(p4.overallProgress, 100)
})

test("downloadPresetImages 支持同源下载、流式进度与 SHA-256 校验", async () => {
  const data = new Uint8Array([0xe9, 0x00, 0x02, 0x40, 0xaa, 0xbb, 0xcc, 0xdd])
  const hash = await sha256Hex(data)
  const progressEvents = []

  const firmware = {
    id: "demo",
    available: true,
    parts: [
      {
        fileName: "demo.bin",
        offset: "0x0",
        path: "/static/firmware/images/esp32c3/demo/demo.bin",
        size: data.length,
        sha256: hash,
      },
    ],
  }

  const images = await downloadPresetImages(firmware, {
    fetchImpl: async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(data.slice(0, 4))
        controller.enqueue(data.slice(4))
        controller.close()
      },
    }), { status: 200, headers: { "content-length": String(data.length) } }),
    onProgress: (status) => progressEvents.push(status.percent),
  })

  assert.equal(images.length, 1)
  assert.equal(images[0].sha256, hash)
  assert.deepEqual(Array.from(images[0].data), Array.from(data))
  assert.equal(progressEvents.at(-1), 100)

  // SHA-256 被篡改时应抛出校验失败错误
  await assert.rejects(
    () => downloadPresetImages({
      ...firmware,
      parts: [{ ...firmware.parts[0], sha256: "f".repeat(64) }],
    }, {
      fetchImpl: async () => new Response(data, { status: 200 }),
    }),
    /SHA-256 不一致/,
  )
})
