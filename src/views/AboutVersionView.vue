<script setup>
import WorkspacePage from "../components/WorkspacePage.vue"
import { releaseNotes } from "../release_notes.js"

const appVersion = __APP_VERSION__
</script>

<template>
  <WorkspacePage title="关于与版本" description="查看项目信息、当前版本和历史更新内容。">
    <el-scrollbar height="100%">
      <el-space direction="vertical" alignment="stretch" fill size="large">
        <el-card shadow="never">
          <el-descriptions title="ESP32 MicroPython 工作台" :column="3" border>
            <el-descriptions-item label="当前版本">v{{ appVersion }}</el-descriptions-item>
            <el-descriptions-item label="运行环境">浏览器</el-descriptions-item>
            <el-descriptions-item label="目标设备">ESP32 · MicroPython</el-descriptions-item>
            <el-descriptions-item label="项目用途" :span="3">
              面向 ESP32 系列芯片的 MicroPython 固件烧录、文件管理、代码执行与设备调试工具。
            </el-descriptions-item>
          </el-descriptions>
        </el-card>

        <el-card v-for="release in releaseNotes" :key="release.version" shadow="never">
          <template #header>
            <el-space>
              <strong>v{{ release.version }} · {{ release.title }}</strong>
              <el-tag v-if="release.version === appVersion" type="success" size="small" effect="plain">当前版本</el-tag>
              <el-text type="info">{{ release.date }}</el-text>
            </el-space>
          </template>
          <el-text>{{ release.summary }}</el-text>
          <el-row :gutter="24">
            <el-col v-for="section in release.sections" :key="section.title" :span="24 / release.sections.length">
              <h4>{{ section.title }}</h4>
              <ul>
                <li v-for="item in section.items" :key="item"><el-text>{{ item }}</el-text></li>
              </ul>
            </el-col>
          </el-row>
        </el-card>
      </el-space>
    </el-scrollbar>
  </WorkspacePage>
</template>
