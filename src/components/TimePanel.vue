<script setup>
import { ref } from "vue"
import { parseToolResult, resultStatement } from "../services/raw_tool.js"

const props = defineProps({ session: { type: Object, required: true }, connected: Boolean })
const deviceTime = ref(null)
const busy = ref(false)
const message = ref("")

// 读取设备 RTC 时间。
async function readTime() {
  busy.value = true
  message.value = ""
  try {
    const output = await props.session.executeRaw(`from machine import RTC
import json
data = list(RTC().datetime())
${resultStatement("data")}`)
    deviceTime.value = parseToolResult(output)
  } catch (error) {
    message.value = error.message
  } finally {
    busy.value = false
  }
}

// 将电脑当前本地时间写入设备 RTC。
async function syncComputerTime() {
  const now = new Date()
  const values = [now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getDay(), now.getHours(), now.getMinutes(), now.getSeconds(), 0]
  busy.value = true
  message.value = ""
  try {
    await props.session.executeRaw(`from machine import RTC
RTC().datetime(${JSON.stringify(values)})
print("TIME_OK")`)
    message.value = "已将电脑本地时间同步到设备"
    await readTime()
  } catch (error) {
    message.value = error.message
  } finally {
    busy.value = false
  }
}

// 通过设备当前网络执行 NTP 校时。
async function syncNtp() {
  busy.value = true
  message.value = ""
  try {
    await props.session.executeRaw(`import ntptime
ntptime.settime()
print("TIME_OK")`)
    message.value = "NTP 校时完成，设备 RTC 当前为 UTC"
    await readTime()
  } catch (error) {
    message.value = error.message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <el-scrollbar><el-space direction="vertical" alignment="stretch" fill>
    <el-space wrap><el-button type="primary" :disabled="!connected" :loading="busy" @click="readTime">读取设备时间</el-button><el-button :disabled="!connected" @click="syncComputerTime">同步电脑时间</el-button><el-button :disabled="!connected" @click="syncNtp">NTP 校时</el-button></el-space>
    <el-result v-if="deviceTime" icon="success" title="设备 RTC 时间" :sub-title="`${deviceTime[0]}-${String(deviceTime[1]).padStart(2, '0')}-${String(deviceTime[2]).padStart(2, '0')} ${String(deviceTime[4]).padStart(2, '0')}:${String(deviceTime[5]).padStart(2, '0')}:${String(deviceTime[6]).padStart(2, '0')}`" />
    <el-alert title="NTP 写入 UTC；同步电脑时间写入浏览器所在时区的本地时间。" type="info" show-icon :closable="false" />
    <el-alert v-if="message" :title="message" type="info" show-icon :closable="false" />
  </el-space></el-scrollbar>
</template>
