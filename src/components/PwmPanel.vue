<script setup>
import { ref } from "vue"

const props = defineProps({ session: { type: Object, required: true }, connected: Boolean })
const pin = ref(2)
const frequency = ref(1000)
const duty = ref(0)
const busy = ref(false)
const message = ref("")

// 创建 PWM 输出并应用频率和占空比。
async function apply() {
  busy.value = true
  message.value = ""
  try {
    await props.session.executeRaw(`from machine import Pin, PWM
pwm = PWM(Pin(${pin.value}), freq=${frequency.value}, duty_u16=${duty.value})
print("PWM_OK")`)
    message.value = `GPIO ${pin.value} 已输出 PWM`
  } catch (error) {
    message.value = error.message
  } finally {
    busy.value = false
  }
}

// 软重启运行时以释放当前 PWM 外设。
async function stop() {
  busy.value = true
  try {
    await props.session.softReset()
    message.value = "已软复位设备并停止调试 PWM"
  } catch (error) {
    message.value = error.message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <el-scrollbar><el-space direction="vertical" alignment="stretch" fill>
    <el-alert title="PWM 会直接驱动所选引脚，请确认该引脚未连接不兼容的外设。" type="warning" show-icon :closable="false" />
    <el-form label-width="90px">
      <el-form-item label="GPIO"><el-input-number v-model="pin" :min="0" :max="48" /></el-form-item>
      <el-form-item label="频率"><el-input-number v-model="frequency" :min="1" :max="40000000" /><el-text type="info"> Hz</el-text></el-form-item>
      <el-form-item label="占空比"><el-slider v-model="duty" :min="0" :max="65535" show-input /></el-form-item>
      <el-form-item><el-space><el-button type="primary" :disabled="!connected" :loading="busy" @click="apply">应用 PWM</el-button><el-button :disabled="!connected" @click="stop">停止并软复位</el-button></el-space></el-form-item>
    </el-form>
    <el-alert v-if="message" :title="message" type="info" show-icon :closable="false" />
  </el-space></el-scrollbar>
</template>
