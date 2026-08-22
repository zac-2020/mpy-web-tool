<script setup>
import { computed, ref } from "vue"
import { findTool, tools } from "../tools/registry.js"

defineProps({ session: { type: Object, required: true }, connected: Boolean })

const selectedToolId = ref("")
const selectedTool = computed(() => findTool(selectedToolId.value))

function openTool(toolId) {
  selectedToolId.value = toolId
}
</script>

<template>
  <section :class="['workspace', 'tool-library-workspace', { 'tool-open': selectedTool }]">
    <template v-if="selectedTool">
      <el-page-header title="工具库" @back="selectedToolId = ''">
        <template #content>
          <el-space>
            <span>{{ selectedTool.name }}</span>
            <el-tag size="small">{{ selectedTool.protocol }}</el-tag>
          </el-space>
        </template>
        <template #extra><el-text type="info">{{ selectedTool.description }}</el-text></template>
      </el-page-header>
      <component
        :is="selectedTool.component"
        class="embedded-tool"
        :session="session"
        :connected="connected"
      />
    </template>

    <el-scrollbar v-else>
      <div class="tool-library-content">
        <el-page-header :icon="null" title="">
          <template #content><span>工具库</span></template>
          <template #extra><el-tag type="info">{{ tools.length }} 个工具</el-tag></template>
        </el-page-header>
        <el-text type="info">选择与当前项目匹配的配置工具，每个工具独立管理一种设备或项目。</el-text>

        <el-row :gutter="16" class="tool-list">
          <el-col v-for="tool in tools" :key="tool.id" :xs="24" :sm="12" :lg="8">
            <el-card shadow="hover">
              <template #header>
                <el-space>
                  <el-tag size="small">{{ tool.category }}</el-tag>
                  <strong>{{ tool.name }}</strong>
                </el-space>
              </template>
              <el-space direction="vertical" alignment="flex-start" fill>
                <el-text>{{ tool.description }}</el-text>
                <el-descriptions :column="1" size="small" border>
                  <el-descriptions-item label="设备类型"><code>{{ tool.deviceType }}</code></el-descriptions-item>
                  <el-descriptions-item label="通信协议"><code>{{ tool.protocol }}</code></el-descriptions-item>
                </el-descriptions>
                <el-button type="primary" @click="openTool(tool.id)">打开工具</el-button>
              </el-space>
            </el-card>
          </el-col>
        </el-row>
      </div>
    </el-scrollbar>
  </section>
</template>
