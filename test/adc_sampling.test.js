import assert from "node:assert/strict"
import test from "node:test"
import { adcStatistics, createDemoSamples } from "../src/services/adc_sampling.js"

test("ADC 演示数据按参数生成，支持最大采样数量并拒绝非法输入", () => {
  const samples = createDemoSamples({ pin: 32, count: 10, intervalMs: 100 })
  assert.equal(samples.length, 10)
  assert.ok(samples.every((value) => Number.isInteger(value) && value >= 0 && value <= 4095))
  assert.notDeepEqual(samples, createDemoSamples({ pin: 33, count: 10, intervalMs: 100 }))
  assert.equal(createDemoSamples({ pin: 32, count: 1000, intervalMs: 1000 }).length, 1000)
  assert.throws(() => createDemoSamples({ pin: 32, count: 9, intervalMs: 10 }), /采样数量/)
  assert.throws(() => createDemoSamples({ pin: 32, count: 10, intervalMs: 1001 }), /采样间隔/)
})

test("ADC 演示统计值正确计算并拒绝空数据", () => {
  assert.deepEqual(adcStatistics([10, 20, 30]), { min: 10, max: 30, average: 20 })
  assert.deepEqual(adcStatistics([7, 7, 7]), { min: 7, max: 7, average: 7 })
  assert.throws(() => adcStatistics([]), /采样数据为空/)
  assert.throws(() => adcStatistics([1, NaN]), /无效数值/)
})
