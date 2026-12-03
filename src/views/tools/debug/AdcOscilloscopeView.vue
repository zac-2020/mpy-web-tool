<script setup>
import { computed, ref } from "vue"
import { adcStatistics, createDemoSamples } from "../../../services/adc_sampling.js"

defineProps({ session: { type: Object, required: true }, connected: Boolean })
const pin = ref(32)
const count = ref(100)
const intervalMs = ref(100)
const result = ref(null)
const errorMessage = ref("")

const waveformPoints = computed(() => {
  if (!result.value) return ""
  const { samples, statistics } = result.value
  const { min, max } = statistics
  return samples.map((value, index) => {
    const x = 24 + index * 952 / (samples.length - 1)
    const y = min === max ? 120 : 216 - (value - min) * 192 / (max - min)
    return `${x.toFixed(2)},${y.toFixed(2)}`
  }).join(" ")
})

function generateDemo() {
  errorMessage.value = ""
  try {
    const samples = createDemoSamples({ pin: pin.value, count: count.value, intervalMs: intervalMs.value })
    result.value = { samples, statistics: adcStatistics(samples), pin: pin.value, intervalMs: intervalMs.value }
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : "演示参数无效，请检查输入"
  }
}

generateDemo()
</script>

<template>
  <el-scrollbar>
    <el-space direction="vertical" alignment="stretch" fill size="large">
      <el-alert title="前端演示：波形和数值均为模拟数据，无需连接设备，也不会读取实际 ADC。" type="info" show-icon :closable="false" />
      <el-form inline @submit.prevent="generateDemo">
        <el-form-item label="ADC 引脚"><el-input-number v-model="pin" :min="0" :max="48" :step="1" /></el-form-item>
        <el-form-item label="采样数量"><el-input-number v-model="count" :min="10" :max="1000" :step="1" /></el-form-item>
        <el-form-item label="采样间隔"><el-input-number v-model="intervalMs" :min="10" :max="1000" :step="1" /><span>毫秒</span></el-form-item>
        <el-form-item><el-button type="primary" native-type="submit">生成演示波形</el-button></el-form-item>
      </el-form>
      <el-alert v-if="errorMessage" :title="errorMessage" type="error" show-icon :closable="false" />
      <el-card v-if="result" shadow="never">
        <template #header><el-space><strong>采样波形</strong><el-tag type="warning" size="small">演示</el-tag></el-space></template>
        <el-text type="info">GPIO {{ result.pin }} · {{ result.samples.length }} 点 · 间隔 {{ result.intervalMs }} 毫秒</el-text>
        <svg class="adc-waveform" viewBox="0 0 1000 240" preserveAspectRatio="none" role="img" aria-label="模拟 ADC 采样波形">
          <line x1="24" y1="72" x2="976" y2="72" stroke="var(--waveform-grid)" />
          <line x1="24" y1="120" x2="976" y2="120" stroke="var(--waveform-grid)" />
          <line x1="24" y1="168" x2="976" y2="168" stroke="var(--waveform-grid)" />
          <polyline :points="waveformPoints" fill="none" stroke="var(--waveform-stroke)" stroke-width="2" vector-effect="non-scaling-stroke" />
        </svg>
        <el-descriptions :column="4" border class="adc-statistics">
          <el-descriptions-item label="采样点数">{{ result.samples.length }}</el-descriptions-item>
          <el-descriptions-item label="最大值">{{ result.statistics.max }}</el-descriptions-item>
          <el-descriptions-item label="最小值">{{ result.statistics.min }}</el-descriptions-item>
          <el-descriptions-item label="平均值">{{ result.statistics.average.toFixed(2) }}</el-descriptions-item>
        </el-descriptions>
      </el-card>
    </el-space>
  </el-scrollbar>
</template>

<style scoped>
.adc-waveform { display: block; width: 100%; height: 260px; margin-top: 12px; background: var(--waveform-bg); border: 1px solid var(--border-strong); border-radius: 8px; }
.adc-statistics { margin-top: 14px; }
</style>
