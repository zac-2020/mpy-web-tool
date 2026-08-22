<script setup>
import { ref } from "vue"
import { parseToolResult, resultStatement } from "../../../services/raw_tool.js"
import { notifyError, notifySuccess } from "../../../services/notification.js"

const props = defineProps({ session: { type: Object, required: true }, connected: Boolean })
const info = ref(null)
const busy = ref(false)

// 读取设备、运行时、内存和文件系统信息。
async function readInfo() {
  busy.value = true
  try {
    const output = await props.session.executeRaw(`import sys, os, gc, machine, json
gc.collect()
u = os.uname()
v = os.statvfs("/")
data = {"system": u.sysname, "node": u.nodename, "release": u.release, "version": u.version, "machine": u.machine, "implementation": sys.implementation.name, "mpy_version": list(sys.implementation.version), "frequency": machine.freq(), "mem_free": gc.mem_free(), "mem_alloc": gc.mem_alloc(), "disk_total": v[0] * v[2], "disk_free": v[0] * v[3]}
${resultStatement("data")}`)
    info.value = parseToolResult(output)
    notifySuccess("设备信息读取完成", "设备信息")
  } catch (error) {
    notifyError(error, "设备信息读取失败")
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <el-scrollbar><el-space direction="vertical" alignment="stretch" fill>
    <el-button type="primary" :disabled="!connected" :loading="busy" @click="readInfo">读取设备信息</el-button>
    <el-descriptions v-if="info" :column="2" border>
      <el-descriptions-item label="设备">{{ info.machine }}</el-descriptions-item>
      <el-descriptions-item label="系统">{{ info.system }} {{ info.release }}</el-descriptions-item>
      <el-descriptions-item label="MicroPython">{{ info.mpy_version.join('.') }}</el-descriptions-item>
      <el-descriptions-item label="CPU 频率">{{ (info.frequency / 1000000).toFixed(0) }} MHz</el-descriptions-item>
      <el-descriptions-item label="可用内存">{{ info.mem_free }} B</el-descriptions-item>
      <el-descriptions-item label="已用内存">{{ info.mem_alloc }} B</el-descriptions-item>
      <el-descriptions-item label="文件系统容量">{{ info.disk_total }} B</el-descriptions-item>
      <el-descriptions-item label="文件系统可用">{{ info.disk_free }} B</el-descriptions-item>
      <el-descriptions-item label="固件版本" :span="2">{{ info.version }}</el-descriptions-item>
    </el-descriptions>
  </el-space></el-scrollbar>
</template>
