<script setup>
import { computed, ref, watch } from "vue"
import WorkspacePage from "../components/WorkspacePage.vue"
import { FileService } from "../services/file_service.js"
import { notifyError, notifyInfo, notifySuccess } from "../services/notification.js"
import { buildLocalProject } from "../services/project_files.js"
import { readDirectoryFiles } from "../services/project_files.js"

const props = defineProps({ session: { type: Object, required: true }, connected: Boolean })
const folderInput = ref(null)
const localProject = ref(buildLocalProject([]))
const deviceTreeKey = ref(0)
const deviceTreeEnabled = ref(false)
const deviceTreeLoading = ref(false)
const clearingDeviceFiles = ref(false)
const deviceTreeError = ref("")
const service = computed(() => new FileService(props.session))
const deviceTreeProps = Object.freeze({
  children: "children",
  label: "label",
  disabled: "disabled",
  isLeaf: "leaf",
})

watch(() => props.connected, () => {
  deviceTreeKey.value += 1
  deviceTreeEnabled.value = false
  deviceTreeLoading.value = false
  deviceTreeError.value = ""
})

function formatSize(size) {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

async function openNativeLocalFolder() {
  try {
    const directory = await globalThis.showDirectoryPicker({ mode: "read" })
    const files = await readDirectoryFiles(directory)
    localProject.value = buildLocalProject(files)
    notifySuccess(`已打开 ${localProject.value.name}，共 ${localProject.value.fileCount} 个文件`, "本地项目")
  } catch (error) {
    if (error.name === "AbortError") return
    notifyError(error, "打开本地文件夹失败")
    folderInput.value?.click()
  }
}

function chooseLocalFolder() {
  if ("showDirectoryPicker" in globalThis) {
    void openNativeLocalFolder()
    return
  }
  folderInput.value?.click()
}

function openLocalFolder(event) {
  const files = Array.from(event.target.files || [])
  if (!files.length) return
  localProject.value = buildLocalProject(files)
  notifySuccess(`已打开 ${localProject.value.name}，共 ${localProject.value.fileCount} 个文件`, "本地项目")
  event.target.value = ""
}

function refreshDeviceTree() {
  if (!props.connected) return
  deviceTreeEnabled.value = true
  deviceTreeError.value = ""
  deviceTreeKey.value += 1
}

async function clearDeviceFiles() {
  if (!props.connected || clearingDeviceFiles.value) return
  clearingDeviceFiles.value = true
  notifyInfo("正在递归删除设备文件并保留 /boot.py…", "清空设备文件")
  try {
    const result = await service.value.clearDeviceFiles()
    notifySuccess(`共删除 ${result.removed.length} 项，已保留 /boot.py`, "设备文件已清空")
  } catch (error) {
    notifyError(error, "清空设备文件失败")
  } finally {
    clearingDeviceFiles.value = false
    deviceTreeEnabled.value = true
    deviceTreeError.value = ""
    deviceTreeKey.value += 1
  }
}

async function loadDeviceNode(node, resolve) {
  if (!props.connected) {
    resolve([])
    return
  }

  const isRoot = node.level === 0
  const path = node.level === 0 ? "/" : node.data.path
  if (isRoot) {
    deviceTreeLoading.value = true
    deviceTreeError.value = ""
  }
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
    if (isRoot) deviceTreeError.value = `读取失败：${error.message}`
    notifyError(error, `读取 ${path} 失败`)
    resolve([])
  } finally {
    if (isRoot) deviceTreeLoading.value = false
  }
}
</script>

<template>
  <WorkspacePage title="设备文件管理" description="在同一个工作区对照本地项目与 MicroPython 设备目录。">
    <input
      ref="folderInput"
      class="hidden-input"
      type="file"
      webkitdirectory
      directory
      multiple
      @change="openLocalFolder"
    />

    <el-row :gutter="12" class="project-grid">
      <el-col :xs="24" :sm="12" class="project-column">
        <el-card class="project-pane" shadow="never" body-class="project-pane-body">
          <template #header>
            <el-row :gutter="8" class="project-pane-heading">
              <el-col :span="24">
                <el-space wrap>
                  <strong>{{ localProject.fileCount ? localProject.name : '本地项目' }}</strong>
                  <el-tag :type="localProject.fileCount ? 'primary' : 'info'" size="small" effect="plain">
                    {{ localProject.fileCount ? '已打开' : '未打开' }}
                  </el-tag>
                </el-space>
              </el-col>
              <el-col :span="24">
                <el-row :gutter="8" align="middle" justify="space-between" class="project-pane-toolbar">
                  <el-col :xs="24" :sm="13">
                    <el-text v-if="localProject.fileCount" type="info" size="small">
                      {{ localProject.fileCount }} 个文件 · {{ formatSize(localProject.totalSize) }}
                    </el-text>
                    <el-text v-else type="info" size="small">选择一个本地项目目录作为工作区</el-text>
                  </el-col>
                  <el-col :xs="24" :sm="11" class="project-pane-actions">
                    <el-button type="primary" plain @click="chooseLocalFolder">
                      {{ localProject.fileCount ? '重新选择' : '打开文件夹' }}
                    </el-button>
                  </el-col>
                </el-row>
              </el-col>
            </el-row>
          </template>

          <el-empty v-if="!localProject.fileCount" description="尚未打开本地项目文件夹" />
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
      </el-col>

      <el-col :xs="24" :sm="12" class="project-column">
        <el-card class="project-pane" shadow="never" body-class="project-pane-body">
          <template #header>
            <el-row :gutter="8" class="project-pane-heading">
              <el-col :span="24">
                <el-space wrap>
                  <strong>MicroPython 设备</strong>
                  <el-tag :type="connected ? 'success' : 'info'" size="small" effect="plain">
                    {{ connected ? '已连接' : '未连接' }}
                  </el-tag>
                  <el-tag v-if="connected" :type="deviceTreeEnabled ? 'primary' : 'info'" size="small" effect="plain">
                    {{ deviceTreeEnabled ? '目录已读取' : '等待读取' }}
                  </el-tag>
                </el-space>
              </el-col>
              <el-col :span="24">
                <el-row :gutter="8" align="middle" justify="space-between" class="project-pane-toolbar">
                  <el-col :xs="24" :sm="9">
                    <el-text type="info" size="small">
                      {{ connected ? '设备根目录 /' : '请先在页面顶部连接设备' }}
                    </el-text>
                  </el-col>
                  <el-col :xs="24" :sm="15" class="project-pane-actions">
                    <el-space wrap>
                      <el-button
                        type="primary"
                        plain
                        :disabled="!connected || clearingDeviceFiles"
                        :loading="deviceTreeLoading"
                        @click="refreshDeviceTree"
                      >
                        {{ deviceTreeEnabled ? '刷新' : '读取文件' }}
                      </el-button>
                      <el-popconfirm
                        title="将删除设备内除 /boot.py 外的所有文件和目录，且无法恢复。确认继续？"
                        confirm-button-text="确认清空"
                        confirm-button-type="danger"
                        cancel-button-text="取消"
                        width="320"
                        @confirm="clearDeviceFiles"
                      >
                        <template #reference>
                          <el-button
                            type="danger"
                            link
                            :disabled="!connected || deviceTreeLoading"
                            :loading="clearingDeviceFiles"
                          >
                            清空设备
                          </el-button>
                        </template>
                      </el-popconfirm>
                    </el-space>
                  </el-col>
                </el-row>
              </el-col>
            </el-row>
          </template>

          <el-empty v-if="!connected" description="连接设备后可读取设备目录" />
          <el-empty v-else-if="!deviceTreeEnabled" description="尚未读取设备文件" />
          <el-tree
            v-else
            :key="deviceTreeKey"
            lazy
            :load="loadDeviceNode"
            :props="deviceTreeProps"
            :empty-text="deviceTreeLoading ? '正在读取设备文件…' : (deviceTreeError || '设备中没有文件')"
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
      </el-col>
    </el-row>
  </WorkspacePage>
</template>
