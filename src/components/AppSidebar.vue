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
  webreplAddress: { type: String, required: true },
  webreplPassword: { type: String, required: true },
  webSerialSupported: Boolean,
  activeWorkspace: { type: String, default: "device-files" },
  workspaces: { type: Array, required: true },
})

const emit = defineEmits([
  "connect",
  "disconnect",
  "select-device",
  "navigate",
  "update:transportType",
  "update:baudRate",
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
          <el-select
            :model-value="transportType"
            :disabled="connectionLocked"
            @update:model-value="emit('update:transportType', $event)"
          >
            <el-option label="Web Serial" value="serial" />
            <el-option label="WebREPL" value="webrepl" />
          </el-select>
        </el-form-item>

        <el-form-item v-if="transportType === 'serial'" label="串口速度">
          <el-select
            :model-value="baudRate"
            :disabled="connectionLocked"
            @update:model-value="emit('update:baudRate', $event)"
          >
            <el-option label="9600" :value="9600" />
            <el-option label="115200（推荐）" :value="115200" />
            <el-option label="460800" :value="460800" />
          </el-select>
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

      <el-button
        v-if="transportType === 'serial' && !flashing"
        plain
        class="sidebar-connect-button"
        :loading="selectingDevice"
        :disabled="connecting"
        @click="emit('select-device')"
      >
        选择设备
      </el-button>
      <el-button
        v-if="flashing"
        type="warning"
        plain
        class="sidebar-connect-button"
        loading
        disabled
      >
        固件操作中
      </el-button>
      <el-button
        v-else-if="!connected"
        type="primary"
        class="sidebar-connect-button"
        :loading="connecting"
        :disabled="transportType === 'serial' && !serialPortSelected"
        @click="emit('connect')"
      >
        连接设备
      </el-button>
      <el-button v-else type="danger" plain class="sidebar-connect-button" @click="emit('disconnect')">
        断开设备
      </el-button>
    </el-card>

    <section class="sidebar-navigation">
      <el-text type="info" size="small" class="sidebar-section-title">工作区</el-text>
      <el-menu
        :default-active="activeWorkspace"
        class="sidebar-menu"
        @select="emit('navigate', $event)"
      >
        <el-menu-item v-for="workspace in workspaces" :key="workspace.id" :index="workspace.id">
          <span>{{ workspace.label }}</span>
        </el-menu-item>
      </el-menu>
    </section>

    <el-text type="info" size="small" class="sidebar-hint">
      工具命令、设备输出和错误会同步显示在右侧终端。
    </el-text>
  </div>
</template>
