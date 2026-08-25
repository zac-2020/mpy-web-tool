<script setup>
import { computed } from "vue"

const props = defineProps({
  connected: Boolean,
  connecting: Boolean,
  selectingDevice: Boolean,
  flashing: Boolean,
  serialPortSelected: Boolean,
  serialPortInfo: Object,
  transportType: { type: String, required: true },
  baudRate: { type: Number, required: true },
  setControlSignals: Boolean,
  webreplAddress: { type: String, required: true },
  webreplPassword: { type: String, required: true },
  webSerialSupported: Boolean,
})

const emit = defineEmits([
  "update:transportType",
  "update:baudRate",
  "update:setControlSignals",
  "update:webreplAddress",
  "update:webreplPassword",
])

const connectionLocked = computed(() => props.connected || props.connecting || props.selectingDevice || props.flashing)
const statusType = computed(() => {
  if (props.flashing) return "warning"
  if (props.selectingDevice) return "warning"
  if (props.connected) return "success"
  if (props.transportType === "serial" && props.serialPortSelected) return "primary"
  return "info"
})
const statusText = computed(() => {
  if (props.flashing) return "烧录中"
  if (props.selectingDevice) return "选择中"
  if (props.connecting) return "连接中"
  if (props.connected) return "在线"
  if (props.transportType === "serial" && props.serialPortSelected) return "已选择"
  return "离线"
})
</script>

<template>
  <div class="app-sidebar-content">
    <el-card class="sidebar-device-card" shadow="never">
      <template #header>
        <el-row align="middle" justify="space-between">
          <el-col :span="14"><strong>设备连接</strong></el-col>
          <el-col :span="10" class="sidebar-device-status">
            <el-tag :type="statusType" size="small" effect="plain">
              {{ statusText }}
            </el-tag>
          </el-col>
        </el-row>
      </template>

      <el-form label-position="top" class="sidebar-connection-form">
        <el-form-item label="连接方式">
          <el-radio-group
            :model-value="transportType"
            :disabled="connectionLocked"
            @change="emit('update:transportType', $event)"
          >
            <el-radio-button value="serial">Web Serial</el-radio-button>
            <el-radio-button value="webrepl">WebREPL</el-radio-button>
          </el-radio-group>
        </el-form-item>

        <el-form-item v-if="transportType === 'serial'" label="串口速度">
          <el-radio-group
            :model-value="baudRate"
            :disabled="connectionLocked"
            @change="emit('update:baudRate', $event)"
          >
            <el-radio-button :value="9600">9600</el-radio-button>
            <el-radio-button :value="115200">115200（推荐）</el-radio-button>
            <el-radio-button :value="460800">460800</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="transportType === 'serial'" label="串口控制线">
          <el-space direction="vertical" alignment="flex-start" :size="4">
            <el-checkbox
              :model-value="setControlSignals"
              :disabled="connectionLocked"
              @update:model-value="emit('update:setControlSignals', $event)"
            >
              连接时设置 DTR/RTS
            </el-checkbox>
            <el-text type="info" size="small">部分 ESP32 设备可能因此复位</el-text>
          </el-space>
        </el-form-item>

        <template v-else>
          <el-form-item label="设备地址">
            <el-input
              :model-value="webreplAddress"
              :disabled="connectionLocked"
              placeholder="192.168.4.1 或 ws://…"
              @update:model-value="emit('update:webreplAddress', $event)"
            />
          </el-form-item>
          <el-form-item label="WebREPL 密码">
            <el-input
              :model-value="webreplPassword"
              :disabled="connectionLocked"
              type="password"
              show-password
              placeholder="请输入密码"
              @update:model-value="emit('update:webreplPassword', $event)"
            />
          </el-form-item>
        </template>
      </el-form>

      <el-alert
        v-if="transportType === 'serial' && !webSerialSupported"
        title="当前浏览器不支持 Web Serial"
        type="error"
        :closable="false"
        show-icon
      />

      <el-descriptions
        v-if="transportType === 'serial' && serialPortInfo"
        :column="1"
        size="small"
        border
        class="sidebar-device-info"
      >
        <el-descriptions-item label="当前设备">{{ serialPortInfo.name }}</el-descriptions-item>
        <el-descriptions-item label="VID">{{ serialPortInfo.vendorId }}</el-descriptions-item>
        <el-descriptions-item label="PID">{{ serialPortInfo.productId }}</el-descriptions-item>
      </el-descriptions>
    </el-card>
  </div>
</template>
