<script setup>
import { ref } from "vue"
import { parseToolResult, resultStatement } from "../../../services/raw_tool.js"
import { notifyError, notifySuccess } from "../../../services/notification.js"

const props = defineProps({ session: { type: Object, required: true }, connected: Boolean })
const pin = ref(2)
const mode = ref("out")
const pull = ref("none")
const value = ref(0)
const result = ref(null)
const busy = ref(false)

// 按当前参数读取输入或设置输出电平。
async function apply() {
  busy.value = true
  try {
    const modeCode = mode.value === "out" ? "Pin.OUT" : "Pin.IN"
    const pullCode = pull.value === "up" ? ", pull=Pin.PULL_UP" : pull.value === "down" ? ", pull=Pin.PULL_DOWN" : ""
    const action = mode.value === "out" ? `p.value(${value.value})` : ""
    const output = await props.session.executeRaw(`from machine import Pin
import json
p = Pin(${pin.value}, ${modeCode}${pullCode})
${action}
data = {"pin": ${pin.value}, "value": p.value()}
${resultStatement("data")}`)
    result.value = parseToolResult(output)
    notifySuccess(`GPIO ${result.value.pin} 已${mode.value === "in" ? "读取" : "设置"}`, "GPIO 调试")
  } catch (error) {
    notifyError(error, "GPIO 操作失败")
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <el-scrollbar><el-space direction="vertical" alignment="stretch" fill>
    <el-alert title="请避开 Flash、USB、启动配置和已连接外设占用的 GPIO。" type="warning" show-icon :closable="false" />
    <el-form label-width="90px">
      <el-form-item label="GPIO"><el-input-number v-model="pin" :min="0" :max="48" /></el-form-item>
      <el-form-item label="模式"><el-radio-group v-model="mode"><el-radio-button value="in">输入</el-radio-button><el-radio-button value="out">输出</el-radio-button></el-radio-group></el-form-item>
      <el-form-item v-if="mode === 'in'" label="上下拉"><el-radio-group v-model="pull"><el-radio-button value="none">无</el-radio-button><el-radio-button value="up">上拉</el-radio-button><el-radio-button value="down">下拉</el-radio-button></el-radio-group></el-form-item>
      <el-form-item v-else label="输出电平"><el-switch v-model="value" :active-value="1" :inactive-value="0" active-text="高" inactive-text="低" /></el-form-item>
      <el-form-item><el-button type="primary" :disabled="!connected" :loading="busy" @click="apply">{{ mode === 'in' ? '读取电平' : '设置电平' }}</el-button></el-form-item>
    </el-form>
    <el-result v-if="result" icon="success" :title="`GPIO ${result.pin}：${result.value ? '高电平' : '低电平'}`" />
  </el-space></el-scrollbar>
</template>
