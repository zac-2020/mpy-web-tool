export function createDemoSamples({ pin, count, intervalMs }) {
  if (!Number.isInteger(pin) || pin < 0 || pin > 48) throw new Error("请选择 0～48 范围内的 ADC 引脚")
  if (!Number.isInteger(count) || count < 10 || count > 1000) throw new Error("采样数量必须是 10～1000 的整数")
  if (!Number.isInteger(intervalMs) || intervalMs < 10 || intervalMs > 1000) throw new Error("采样间隔必须是 10～1000 毫秒的整数")
  return Array.from({ length: count }, (_, index) => Math.round(
    2048 + 1150 * Math.sin(index * intervalMs / 900 + pin * 0.17) + 330 * Math.sin(index * intervalMs / 160),
  ))
}

export function adcStatistics(samples) {
  if (!Array.isArray(samples) || !samples.length) throw new Error("采样数据为空，无法计算统计值")
  let min = Infinity
  let max = -Infinity
  let sum = 0
  for (const value of samples) {
    if (!Number.isFinite(value)) throw new Error("采样数据包含无效数值")
    min = Math.min(min, value)
    max = Math.max(max, value)
    sum += value
  }
  return { min, max, average: sum / samples.length }
}
