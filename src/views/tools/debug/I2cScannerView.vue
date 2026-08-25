<script setup>
import { ref } from "vue"
import { parseToolResult, resultStatement } from "../../../services/raw_tool.js"
import { notifyError, notifySuccess } from "../../../services/notification.js"

const props = defineProps({ session: { type: Object, required: true }, connected: Boolean })
const bus = ref(0)
const scl = ref(9)
const sda = ref(8)
const frequency = ref(100000)
const addresses = ref([])
const busy = ref(false)

// 使用指定引脚初始化 I²C 并扫描从机地址。
async function scan() {
  busy.value = true
  try {
    const output = await props.session.executeRaw(`from machine import Pin, I2C
import json
i2c = I2C(${bus.value}, scl=Pin(${scl.value}), sda=Pin(${sda.value}), freq=${frequency.value})
data = i2c.scan()
${resultStatement("data")}`)
    addresses.value = parseToolResult(output)
    notifySuccess(`扫描完成，发现 ${addresses.value.length} 个设备`, "I²C 扫描")
  } catch (error) {
    notifyError(error, "I²C 扫描失败")
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <el-scrollbar><el-space direction="vertical" alignment="stretch" fill>
    <el-alert title="请先确认 SDA、SCL 引脚和电压，错误接线可能损坏设备。" type="warning" show-icon :closable="false" />
    <el-form inline>
      <el-form-item label="总线"><el-input-number v-model="bus" :min="0" :max="2" /></el-form-item>
      <el-form-item label="SCL"><el-input-number v-model="scl" :min="0" :max="48" /></el-form-item>
      <el-form-item label="SDA"><el-input-number v-model="sda" :min="0" :max="48" /></el-form-item>
      <el-form-item label="频率"><el-radio-group v-model="frequency"><el-radio-button :value="100000">100 kHz</el-radio-button><el-radio-button :value="400000">400 kHz</el-radio-button></el-radio-group></el-form-item>
      <el-form-item><el-button type="primary" :disabled="!connected" :loading="busy" @click="scan">开始扫描</el-button></el-form-item>
    </el-form>
    <el-empty v-if="!addresses.length" description="暂无 I²C 设备" />
    <el-space v-else wrap><el-tag v-for="address in addresses" :key="address" size="large">0x{{ address.toString(16).padStart(2, '0').toUpperCase() }}</el-tag></el-space>
  </el-space></el-scrollbar>
</template>
