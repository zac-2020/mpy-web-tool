import assert from "node:assert/strict"
import test from "node:test"
import * as progress from "../src/components/operation_progress.js"

test("随机进度持续前进且不会超过 95%", () => {
  assert.equal(progress.nextRandomProgress(0, () => 0), 1)
  assert.equal(progress.nextRandomProgress(90, () => 0.999), 95)
  assert.equal(progress.nextRandomProgress(95, () => 0.5), 95)
})

test("烧录进度使用 esptool 回调提供的传输总量", () => {
  assert.equal(progress.flashWriteProgress(200, 400), 50)
  assert.equal(progress.flashWriteProgress(2, 3), 66)
})

test("写入前擦除按擦除、烧录的顺序执行", async () => {
  const calls = []
  await progress.runFlashSteps(true, async () => calls.push("erase"), async () => calls.push("flash"))
  assert.deepEqual(calls, ["erase", "flash"])
})
