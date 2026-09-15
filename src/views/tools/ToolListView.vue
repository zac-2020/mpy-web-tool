<script setup>
defineProps({ tools: { type: Array, required: true } })
const emit = defineEmits(["open-tool"])
</script>

<template>
  <el-scrollbar class="tool-library-content">
    <div class="tool-list-frame">
      <el-row :gutter="16" class="tool-list">
        <el-col v-for="tool in tools" :key="tool.id" :span="8">
          <el-card
            class="tool-card"
            shadow="hover"
            role="button"
            tabindex="0"
            @click="emit('open-tool', tool.id)"
            @keydown.enter="emit('open-tool', tool.id)"
            @keydown.space.prevent="emit('open-tool', tool.id)"
          >
            <template #header>
              <el-space>
                <el-tag size="small">{{ tool.category }}</el-tag>
                <el-tag v-if="tool.demo" size="small" type="warning">演示</el-tag>
                <strong>{{ tool.name }}</strong>
              </el-space>
            </template>
            <el-space direction="vertical" alignment="flex-start" fill>
              <el-text>{{ tool.description }}</el-text>
              <el-descriptions :column="1" size="small" border>
                <el-descriptions-item label="设备类型"><code>{{ tool.deviceType }}</code></el-descriptions-item>
                <el-descriptions-item label="通信协议"><code>{{ tool.protocol }}</code></el-descriptions-item>
                <el-descriptions-item v-if="tool.detectionField" label="检测字段"><code>{{ tool.detectionField }}</code></el-descriptions-item>
              </el-descriptions>
            </el-space>
          </el-card>
        </el-col>
      </el-row>
    </div>
  </el-scrollbar>
</template>
