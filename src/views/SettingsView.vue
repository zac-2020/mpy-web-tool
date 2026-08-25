<script setup>
import WorkspacePage from "../components/WorkspacePage.vue"
import { preferences, savePreference } from "../preferences.js"

defineProps({
  navigationStyle: { type: String, required: true },
  connected: Boolean,
})

const emit = defineEmits(["update:navigationStyle"])
const set = (key, value) => savePreference(key, value)
</script>

<template>
  <WorkspacePage title="设置" description="管理工作台的本地偏好设置。">
    <el-scrollbar height="100%">
      <el-space direction="vertical" alignment="stretch" fill size="large">
        <el-card shadow="never">
          <template #header>
            <div class="card-title">
              <strong>界面与终端</strong>
              <el-tag size="small" effect="plain">即时生效</el-tag>
            </div>
          </template>
          <el-form label-position="top">
            <el-row :gutter="16">
              <el-col :span="12">
                <el-form-item label="导航风格">
                  <el-radio-group :model-value="navigationStyle" @change="emit('update:navigationStyle', $event)">
                    <el-radio-button value="1">风格 1 · 左侧导航</el-radio-button>
                    <el-radio-button value="2">风格 2 · 顶部导航</el-radio-button>
                  </el-radio-group>
                </el-form-item>
              </el-col>
              <el-col :span="12">
                <el-form-item label="终端默认状态">
                  <el-switch :model-value="preferences.terminalExpanded" active-text="默认展开" inactive-text="默认收起" @change="set('terminalExpanded', $event)" />
                </el-form-item>
              </el-col>
              <el-col :span="12">
                <el-form-item label="终端默认高度（%）">
                  <el-slider :model-value="preferences.terminalHeight" :min="20" :max="70" show-input @update:model-value="set('terminalHeight', $event)" />
                </el-form-item>
              </el-col>
              <el-col :span="12">
                <el-form-item label="终端字体大小">
                  <el-slider :model-value="preferences.terminalFontSize" :min="10" :max="22" show-input @update:model-value="set('terminalFontSize', $event)" />
                </el-form-item>
              </el-col>
              <el-col :span="24">
                <el-form-item label="终端输出">
                  <el-switch :model-value="preferences.terminalAutoScroll" active-text="自动滚动到底部" inactive-text="保持当前查看位置" @change="set('terminalAutoScroll', $event)" />
                </el-form-item>
              </el-col>
            </el-row>
          </el-form>
        </el-card>

        <el-card shadow="never">
          <template #header>
            <div class="card-title">
              <strong>连接默认值</strong>
              <el-tag size="small" effect="plain">本地保存</el-tag>
            </div>
          </template>
          <el-alert v-if="connected" title="设备已连接，断开后才能修改连接默认值。" type="info" :closable="false" show-icon />
          <el-form label-position="top">
            <el-row :gutter="16">
              <el-col :span="8">
                <el-form-item label="默认连接方式">
                  <el-select :model-value="preferences.transportType" :disabled="connected" @update:model-value="set('transportType', $event)">
                    <el-option label="Web Serial" value="serial" />
                    <el-option label="WebREPL" value="webrepl" />
                  </el-select>
                </el-form-item>
              </el-col>
              <el-col :span="8">
                <el-form-item label="默认串口速度">
                  <el-select :model-value="preferences.baudRate" :disabled="connected" @update:model-value="set('baudRate', $event)">
                    <el-option label="9600" :value="9600" />
                    <el-option label="115200（推荐）" :value="115200" />
                    <el-option label="460800" :value="460800" />
                  </el-select>
                </el-form-item>
              </el-col>
              <el-col :span="8">
                <el-form-item label="串口控制线">
                  <el-switch :model-value="preferences.setControlSignals" :disabled="connected" active-text="连接时设置 DTR/RTS" inactive-text="连接时不设置" @change="set('setControlSignals', $event)" />
                </el-form-item>
              </el-col>
            </el-row>
          </el-form>
          <el-text type="info">WebREPL 密码不会保存。</el-text>
        </el-card>

        <el-card shadow="never">
          <template #header>
            <div class="card-title">
              <strong>固件烧录默认值</strong>
              <el-tag size="small" effect="plain">下次进入烧录页生效</el-tag>
            </div>
          </template>
          <el-form label-position="top">
            <el-row :gutter="16">
              <el-col :span="8">
                <el-form-item label="烧录速度">
                  <el-select :model-value="preferences.firmwareBaudRate" @update:model-value="set('firmwareBaudRate', $event)">
                    <el-option label="115200" :value="115200" />
                    <el-option label="460800（推荐）" :value="460800" />
                    <el-option label="921600" :value="921600" />
                  </el-select>
                </el-form-item>
              </el-col>
              <el-col :span="8">
                <el-form-item label="擦除">
                  <el-switch :model-value="preferences.firmwareEraseAll" active-text="写入前擦除 Flash" inactive-text="不预先擦除" @change="set('firmwareEraseAll', $event)" />
                </el-form-item>
              </el-col>
              <el-col :span="8">
                <el-form-item label="传输">
                  <el-switch :model-value="preferences.firmwareCompress" active-text="启用压缩传输" inactive-text="不压缩" @change="set('firmwareCompress', $event)" />
                </el-form-item>
              </el-col>
              <el-col :span="24">
                <el-form-item label="Flash 模式">
                  <el-radio-group :model-value="preferences.flashMode" size="small" @change="set('flashMode', $event)">
                    <el-radio-button v-for="value in ['keep', 'dio', 'qio', 'dout', 'qout']" :key="value" :value="value">{{ value }}</el-radio-button>
                  </el-radio-group>
                </el-form-item>
              </el-col>
              <el-col :span="24">
                <el-form-item label="SPI 频率">
                  <el-radio-group :model-value="preferences.flashFrequency" size="small" @change="set('flashFrequency', $event)">
                    <el-radio-button v-for="value in ['keep', '80m', '60m', '48m', '40m', '30m', '26m', '20m']" :key="value" :value="value">{{ value }}</el-radio-button>
                  </el-radio-group>
                </el-form-item>
              </el-col>
              <el-col :span="24">
                <el-form-item label="Flash 容量">
                  <el-radio-group :model-value="preferences.flashSize" size="small" @change="set('flashSize', $event)">
                    <el-radio-button v-for="value in ['keep', 'detect', '2MB', '4MB', '8MB', '16MB', '32MB']" :key="value" :value="value">{{ value }}</el-radio-button>
                  </el-radio-group>
                </el-form-item>
              </el-col>
            </el-row>
          </el-form>
        </el-card>

        <el-card shadow="never">
          <template #header>
            <div class="card-title">
              <strong>通知与确认</strong>
              <el-tag size="small" effect="plain">即时生效</el-tag>
            </div>
          </template>
          <el-form label-position="top">
            <el-row :gutter="16">
              <el-col :span="8">
                <el-form-item label="通知位置">
                  <el-select :model-value="preferences.notificationPosition" @update:model-value="set('notificationPosition', $event)">
                    <el-option label="右下" value="bottom-right" />
                    <el-option label="左下" value="bottom-left" />
                    <el-option label="右上" value="top-right" />
                    <el-option label="左上" value="top-left" />
                  </el-select>
                </el-form-item>
              </el-col>
              <el-col :span="8">
                <el-form-item label="通知显示时长（秒）">
                  <el-slider :model-value="preferences.notificationDuration" :min="1" :max="10" show-input @update:model-value="set('notificationDuration', $event)" />
                </el-form-item>
              </el-col>
              <el-col :span="8">
                <el-form-item label="高危操作确认">
                  <el-switch :model-value="preferences.confirmTextRequired" active-text="要求输入“确认”" inactive-text="仅点击确认按钮" @change="set('confirmTextRequired', $event)" />
                </el-form-item>
              </el-col>
            </el-row>
          </el-form>
        </el-card>

        <el-text type="info">所有设置只保存在当前浏览器，不会上传到设备或服务器。</el-text>
      </el-space>
    </el-scrollbar>
  </WorkspacePage>
</template>
