<script setup>
import { computed, ref, watch } from "vue"
import { FileService } from "../services/file_service.js"
import { buildLocalProject } from "../services/project_files.js"

const props = defineProps({ session: { type: Object, required: true }, connected: Boolean })
const folderInput = ref(null)
const localProject = ref(buildLocalProject([]))
const deviceTreeKey = ref(0)
const message = ref("")
const service = computed(() => new FileService(props.session))

watch(() => props.connected, () => {
  deviceTreeKey.value += 1
  message.value = ""
})

function formatSize(size) {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

function chooseLocalFolder() {
  folderInput.value?.click()
}

function openLocalFolder(event) {
  const files = Array.from(event.target.files || [])
  if (!files.length) return
  localProject.value = buildLocalProject(files)
  message.value = `已打开 ${localProject.value.name}，共 ${localProject.value.fileCount} 个文件`
  event.target.value = ""
}

function refreshDeviceTree() {
  if (!props.connected) return
  message.value = ""
  deviceTreeKey.value += 1
}

async function loadDeviceNode(node, resolve) {
  if (!props.connected) {
    resolve([])
    return
  }

  const path = node.level === 0 ? "/" : node.data.path
  try {
    const entries = await service.value.list(path)
    entries.sort((left, right) => {
      if (left.type !== right.type) return left.type === "dir" ? -1 : 1
      return left.name.localeCompare(right.name, "zh-CN")
    })
    resolve(entries.map((entry) => ({
      id: path === "/" ? `/${entry.name}` : `${path}/${entry.name}`,
      label: entry.name,
      path: path === "/" ? `/${entry.name}` : `${path}/${entry.name}`,
      type: entry.type,
      size: entry.size,
      leaf: entry.type !== "dir",
    })))
  } catch (error) {
    message.value = `读取 ${path} 失败：${error.message}`
    resolve([])
  }
}
</script>

<template>
  <section class="workspace project-workspace">
    <header class="project-heading">
      <div>
        <h2>项目管理</h2>
        <p>对照本地项目与设备目录，后续可在这里执行上传和智能同步。</p>
      </div>
      <div class="project-actions">
        <el-button type="primary" @click="chooseLocalFolder">打开本地文件夹</el-button>
        <input
          ref="folderInput"
          class="hidden-input"
          type="file"
          webkitdirectory
          directory
          multiple
          @change="openLocalFolder"
        />
        <el-button :disabled="!connected" @click="refreshDeviceTree">刷新设备文件</el-button>
      </div>
    </header>

    <div class="project-grid">
      <el-card class="project-pane" shadow="never" body-class="project-pane-body">
        <template #header>
          <div class="card-title">
            <strong>本地文件夹</strong>
            <span v-if="localProject.fileCount">
              {{ localProject.fileCount }} 个文件 · {{ formatSize(localProject.totalSize) }}
            </span>
          </div>
        </template>
        <el-empty v-if="!localProject.fileCount" description="打开本地项目文件夹后显示目录结构">
          <el-button type="primary" @click="chooseLocalFolder">打开文件夹</el-button>
        </el-empty>
        <el-tree
          v-else
          :data="localProject.tree"
          node-key="id"
          :default-expanded-keys="localProject.tree.map((node) => node.id)"
          :expand-on-click-node="false"
          class="project-tree"
        >
          <template #default="{ data }">
            <span class="project-tree-node">
              <span class="project-tree-name"><i>{{ data.type === 'dir' ? '📁' : '📄' }}</i>{{ data.label }}</span>
              <small v-if="data.type === 'file'">{{ formatSize(data.size) }}</small>
            </span>
          </template>
        </el-tree>
      </el-card>

      <el-card class="project-pane" shadow="never" body-class="project-pane-body">
        <template #header>
          <div class="card-title">
            <strong>设备文件</strong>
            <span>{{ connected ? '按目录展开读取' : '设备未连接' }}</span>
          </div>
        </template>
        <el-empty v-if="!connected" description="连接设备后显示设备目录" />
        <el-tree
          v-else
          :key="deviceTreeKey"
          lazy
          :load="loadDeviceNode"
          node-key="id"
          :expand-on-click-node="false"
          class="project-tree"
        >
          <template #default="{ data }">
            <span class="project-tree-node">
              <span class="project-tree-name"><i>{{ data.type === 'dir' ? '📁' : '📄' }}</i>{{ data.label }}</span>
              <small v-if="data.type === 'file'">{{ formatSize(data.size) }}</small>
            </span>
          </template>
        </el-tree>
      </el-card>
    </div>

    <el-alert v-if="message" :title="message" type="info" show-icon :closable="false" />
  </section>
</template>
