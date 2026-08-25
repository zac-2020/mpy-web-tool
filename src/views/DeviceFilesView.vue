<script setup>
import { computed, ref, shallowRef, watch } from "vue"
import ConfirmDialog from "../components/ConfirmDialog.vue"
import DiffSyncDialog from "../components/DiffSyncDialog.vue"
import OperationProgressDialog from "../components/OperationProgressDialog.vue"
import WorkspacePage from "../components/WorkspacePage.vue"
import { formatBytes } from "../format.js"
import { FileService } from "../services/file_service.js"
import { notifyError, notifyInfo, notifySuccess } from "../services/notification.js"
import { buildLocalProject, buildProjectUpload, buildSyncPlan, prepareDiffSync, prepareProjectUpload, readDirectoryFiles, runProjectUpload } from "../services/project_files.js"

const props = defineProps({ session: { type: Object, required: true }, connected: Boolean })
const folderInput = ref(null)
const localDirectoryHandle = shallowRef(null)
const localProject = ref(buildLocalProject([]))
const refreshingLocalProject = ref(false)
const deviceTreeKey = ref(0)
const deviceTreeEnabled = ref(false)
const deviceTreeLoading = ref(false)
const clearingDeviceFiles = ref(false)
const uploading = ref(false)
const projectUploadMode = ref("")
const uploadCancelling = ref(false)
const uploadProgress = ref(0)
const uploadMessage = ref("")
const downloadingPath = ref("")
const deviceTreeError = ref("")
const syncAnalyzing = ref(false)
const syncPreviewVisible = ref(false)
const syncPlan = ref(null)
const syncing = ref(false)
const bootConfirmDialog = ref(null)
let pendingDeleteExtras = false
const service = computed(() => new FileService(props.session))
const fileTransferBusy = computed(() => refreshingLocalProject.value || !!projectUploadMode.value || uploading.value || syncAnalyzing.value || syncing.value || clearingDeviceFiles.value || !!downloadingPath.value)
const deviceTreeProps = Object.freeze({
  children: "children",
  label: "label",
  disabled: "disabled",
  isLeaf: "leaf",
})
let uploadController

watch(() => props.connected, () => {
  deviceTreeKey.value += 1
  deviceTreeEnabled.value = false
  deviceTreeLoading.value = false
  deviceTreeError.value = ""
  syncPreviewVisible.value = false
  syncPlan.value = null
})

async function openNativeLocalFolder() {
  try {
    const directory = await globalThis.showDirectoryPicker({ mode: "read" })
    localDirectoryHandle.value = directory
    if (!await refreshLocalFolder(false)) return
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
  localDirectoryHandle.value = null
  localProject.value = buildLocalProject(files)
  notifySuccess(`已打开 ${localProject.value.name}，共 ${localProject.value.fileCount} 个文件`, "本地项目")
  event.target.value = ""
}

async function refreshLocalFolder(showSuccess = true) {
  if (!localDirectoryHandle.value || refreshingLocalProject.value) return false
  refreshingLocalProject.value = true
  try {
    const files = await readDirectoryFiles(localDirectoryHandle.value)
    localProject.value = buildLocalProject(files)
    if (showSuccess) {
      notifySuccess(`已刷新 ${localProject.value.name}，共 ${localProject.value.fileCount} 个文件`, "本地项目")
    }
    return true
  } catch (error) {
    notifyError(error, "刷新本地文件失败")
    return false
  } finally {
    refreshingLocalProject.value = false
  }
}

function refreshDeviceTree() {
  if (!props.connected) return
  deviceTreeEnabled.value = true
  deviceTreeError.value = ""
  deviceTreeKey.value += 1
}

async function uploadLocalProject(upload) {
  if (!props.connected || !localProject.value.fileCount || uploading.value) return
  const totalSize = upload.files.reduce((total, item) => total + item.size, 0)
  let completedSize = 0
  const controller = new AbortController()
  uploadController = controller
  uploading.value = true
  uploadCancelling.value = false
  uploadProgress.value = 0
  try {
    await props.session.executeRawBatch(async (executeRaw) => {
      const batchService = new FileService({ executeRaw })
      await batchService.ensureDirectories(upload.directories)
      controller.signal.throwIfAborted()
      for (const item of upload.files) {
        controller.signal.throwIfAborted()
        uploadMessage.value = `正在上传 ${item.path}…`
        const bytes = item.bytes
        await batchService.writeBytes(item.path, bytes, (written) => {
          uploadProgress.value = totalSize ? Math.round((completedSize + written) * 100 / totalSize) : 0
        }, controller.signal)
        completedSize += bytes.length
      }
      await batchService.deleteSyncManifest()
    })
    uploadProgress.value = 100
    notifySuccess(`已上传 ${upload.files.length} 个文件到设备`, "项目上传完成")
  } catch (error) {
    if (error.name === "AbortError") {
      notifyInfo("上传已中止；已完成的文件保留，当前临时文件已清理", "项目上传")
    } else {
      notifyError(error, "项目上传失败")
    }
  } finally {
    if (uploadController === controller) uploadController = null
    uploading.value = false
    uploadCancelling.value = false
  }
}

async function startProjectUpload(mode) {
  if (!props.connected || !localProject.value.fileCount || fileTransferBusy.value) return
  projectUploadMode.value = mode
  let deviceChanged = false
  try {
    if (localDirectoryHandle.value && !await refreshLocalFolder(false)) return
    if (!localProject.value.fileCount) {
      notifyInfo("刷新后本地项目中没有可上传文件", "项目上传")
      return
    }
    await runProjectUpload(
      mode,
      () => prepareProjectUpload(buildProjectUpload(localProject.value)),
      () => {
        deviceChanged = true
        return clearDeviceFiles(false)
      },
      (upload) => {
        deviceChanged = true
        return uploadLocalProject(upload)
      },
    )
  } catch (error) {
    notifyError(error, "项目上传失败")
  } finally {
    projectUploadMode.value = ""
    if (deviceChanged) {
      deviceTreeEnabled.value = false
      deviceTreeLoading.value = false
      deviceTreeError.value = ""
    }
  }
}

async function analyzeDiffSync() {
  if (!props.connected || !localProject.value.fileCount || fileTransferBusy.value) return
  syncAnalyzing.value = true
  try {
    if (localDirectoryHandle.value && !await refreshLocalFolder(false)) return
    const prepared = await prepareDiffSync(localProject.value)
    const snapshot = await service.value.scanSyncState()
    const plan = buildSyncPlan(prepared, snapshot)
    plan.manifestStatus = snapshot.manifestStatus
    syncPlan.value = plan
    const extraCount = plan.extraFiles.length + plan.extraDirectories.length
    if (!plan.uploads.length && !extraCount) {
      notifyInfo("本地项目与设备状态一致，无需同步", "差异同步")
      return
    }
    syncPreviewVisible.value = true
  } catch (error) {
    notifyError(error, "差异分析失败")
  } finally {
    syncAnalyzing.value = false
  }
}

function requestDiffSync(deleteExtras) {
  if (!syncPlan.value) return
  syncPreviewVisible.value = false
  pendingDeleteExtras = deleteExtras
  if (syncPlan.value.hasBootChange) {
    bootConfirmDialog.value?.open()
    return
  }
  void executeDiffSync()
}

async function executeDiffSync() {
  const plan = syncPlan.value
  if (!props.connected || !plan || syncing.value) return
  const controller = new AbortController()
  const extras = pendingDeleteExtras ? [...plan.extraFiles, ...plan.extraDirectories] : []
  const totalUnits = plan.conflicts.length + plan.uploads.length + extras.length + 1
  let completedUnits = 0
  let deviceChanged = false
  uploadController = controller
  uploadCancelling.value = false
  uploadProgress.value = 0
  uploadMessage.value = "正在准备差异同步…"
  syncing.value = true

  const updateProgress = (partial = 0) => {
    uploadProgress.value = Math.min(99, Math.round((completedUnits + partial) * 100 / totalUnits))
  }

  try {
    await props.session.executeRawBatch(async (executeRaw) => {
      deviceChanged = true
      const batchService = new FileService({ executeRaw })
      if (plan.conflicts.length) {
        uploadMessage.value = "正在处理设备路径冲突…"
        await batchService.removeSyncEntries(plan.conflicts, controller.signal)
        completedUnits += plan.conflicts.length
        updateProgress()
      }

      await batchService.ensureDirectories(plan.directories)
      for (const item of plan.uploads) {
        controller.signal.throwIfAborted()
        uploadMessage.value = `正在同步 ${item.path}…`
        await batchService.writeBytes(item.path, item.bytes, (written, total) => {
          updateProgress(total ? written / total : 0)
        }, controller.signal)
        completedUnits += 1
        updateProgress()
      }

      if (extras.length) {
        uploadMessage.value = "正在删除设备多余文件…"
        await batchService.removeSyncEntries(extras, controller.signal)
        completedUnits += extras.length
        updateProgress()
      }

      controller.signal.throwIfAborted()
      uploadMessage.value = "正在更新设备同步状态…"
      await batchService.writeSyncManifest(plan.manifest, controller.signal)
      completedUnits += 1
    })
    uploadProgress.value = 100
    notifySuccess(
      `已同步 ${plan.uploads.length} 个文件${extras.length ? `，删除 ${extras.length} 项` : ""}`,
      "差异同步完成",
    )
  } catch (error) {
    if (error.name === "AbortError") {
      notifyInfo("差异同步已中止；状态清单未更新", "差异同步")
    } else {
      notifyError(error, "差异同步失败")
    }
  } finally {
    if (uploadController === controller) uploadController = null
    uploadCancelling.value = false
    syncing.value = false
    syncPlan.value = null
    if (deviceChanged) {
      deviceTreeEnabled.value = false
      deviceTreeLoading.value = false
      deviceTreeError.value = ""
    }
  }
}


function cancelUpload() {
  if (!uploadController || uploadController.signal.aborted) return
  uploadCancelling.value = true
  uploadMessage.value = syncing.value ? "正在中止差异同步并清理临时文件…" : "正在中止上传并清理临时文件…"
  uploadController.abort()
}

async function downloadDeviceFile(file) {
  if (!props.connected || file.type !== "file" || fileTransferBusy.value) return
  downloadingPath.value = file.path
  try {
    const bytes = await service.value.readBytes(file.path)
    const url = URL.createObjectURL(new Blob([bytes]))
    const link = document.createElement("a")
    link.href = url
    link.download = file.label
    link.click()
    URL.revokeObjectURL(url)
    notifySuccess(`${file.label} 已交给浏览器下载`, "设备文件下载")
  } catch (error) {
    notifyError(error, `下载 ${file.path} 失败`)
  } finally {
    downloadingPath.value = ""
  }
}

async function clearDeviceFiles(refreshAfter = true) {
  if (!props.connected || clearingDeviceFiles.value) return
  clearingDeviceFiles.value = true
  try {
    const result = await service.value.clearDeviceFiles()
    notifySuccess(`共删除 ${result.removed.length} 项，已保留 /boot.py`, "设备文件已清空")
    return true
  } catch (error) {
    notifyError(error, "清空设备文件失败")
    return false
  } finally {
    clearingDeviceFiles.value = false
    if (refreshAfter) refreshDeviceTree()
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
    <template #actions>
      <el-space wrap>
        <el-button-group>
          <el-button plain :disabled="fileTransferBusy" @click="chooseLocalFolder">
            {{ localProject.fileCount ? '更换文件夹' : '打开文件夹' }}
          </el-button>
          <el-button
            :disabled="!localDirectoryHandle || fileTransferBusy"
            :loading="refreshingLocalProject"
            @click="refreshLocalFolder()"
          >
            刷新本地文件
          </el-button>
        </el-button-group>

        <el-button-group>
          <el-button type="success" plain :disabled="!connected || !localProject.fileCount || fileTransferBusy" :loading="syncAnalyzing" @click="analyzeDiffSync">
            差异同步
          </el-button>
          <el-button
            type="primary"
            :disabled="!connected || !localProject.fileCount || fileTransferBusy"
            :loading="projectUploadMode === 'incremental' && uploading"
            @click="startProjectUpload('incremental')"
          >
            增量上传
          </el-button>
          <ConfirmDialog
            title="确认纯净上传"
            message="将先清空设备内除 /boot.py 外的所有文件和目录，再上传当前项目。此操作无法恢复。"
            confirm-button-text="开始纯净上传"
            confirm-button-type="danger"
            @confirm="startProjectUpload('clean')"
          >
            <template #reference="{ open }">
              <el-button
                type="danger"
                plain
                :disabled="!connected || !localProject.fileCount || fileTransferBusy"
                :loading="projectUploadMode === 'clean'"
                @click="open"
              >
                纯净上传
              </el-button>
            </template>
          </ConfirmDialog>
        </el-button-group>

        <el-button-group>
          <el-button
            type="primary"
            plain
            :disabled="!connected || clearingDeviceFiles || fileTransferBusy"
            :loading="deviceTreeLoading"
            @click="refreshDeviceTree"
          >
            {{ deviceTreeEnabled ? '刷新设备文件' : '读取设备文件' }}
          </el-button>
          <ConfirmDialog
            title="确认清空设备文件"
            message="将删除设备内除 /boot.py 外的所有文件和目录，且无法恢复。确认继续？"
            confirm-button-text="确认清空"
            confirm-button-type="danger"
            @confirm="clearDeviceFiles"
          >
            <template #reference="{ open }">
              <el-button
                type="danger"
                :disabled="!connected || deviceTreeLoading || fileTransferBusy"
                :loading="clearingDeviceFiles"
                @click="open"
              >
                清空设备文件
              </el-button>
            </template>
          </ConfirmDialog>
        </el-button-group>
      </el-space>
    </template>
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
      <el-col :span="12" class="project-column">
        <el-card class="project-pane" shadow="never" body-class="project-pane-body">
          <template #header>
            <div class="card-title">
              <el-space wrap>
                <strong>{{ localProject.fileCount ? localProject.name : '本地项目' }}</strong>
                <el-tag :type="localProject.fileCount ? 'primary' : 'info'" size="small" effect="plain">
                  {{ localProject.fileCount ? '已打开' : '未打开' }}
                </el-tag>
              </el-space>
              <el-text v-if="localProject.fileCount" type="info" size="small">
                {{ localProject.fileCount }} 个文件 · {{ formatBytes(localProject.totalSize) }}
              </el-text>
              <el-text v-else type="info" size="small">选择一个本地项目目录作为工作区</el-text>
            </div>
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
                <small v-if="data.type === 'file'">{{ formatBytes(data.size) }}</small>
              </span>
            </template>
          </el-tree>
        </el-card>
      </el-col>

      <el-col :span="12" class="project-column">
        <el-card class="project-pane" shadow="never" body-class="project-pane-body">
          <template #header>
            <div class="card-title">
              <el-space wrap>
                <strong>MicroPython 设备</strong>
                <el-tag :type="connected ? 'success' : 'info'" size="small" effect="plain">
                  {{ connected ? '已连接' : '未连接' }}
                </el-tag>
                <el-tag v-if="connected" :type="deviceTreeEnabled ? 'primary' : 'info'" size="small" effect="plain">
                  {{ deviceTreeEnabled ? '目录已读取' : '等待读取' }}
                </el-tag>
              </el-space>
              <el-text type="info" size="small">
                {{ connected ? '设备根目录 /' : '请先在页面顶部连接设备' }}
              </el-text>
            </div>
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
                <el-space v-if="data.type === 'file'" :size="8">
                  <small>{{ formatBytes(data.size) }}</small>
                  <el-button
                    type="primary"
                    link
                    :disabled="fileTransferBusy"
                    :loading="downloadingPath === data.path"
                    @click.stop="downloadDeviceFile(data)"
                  >
                    下载
                  </el-button>
                </el-space>
              </span>
            </template>
          </el-tree>
        </el-card>
      </el-col>
    </el-row>

    <DiffSyncDialog
      v-model="syncPreviewVisible"
      :plan="syncPlan"
      @execute="requestDiffSync"
    />
    <ConfirmDialog
      ref="bootConfirmDialog"
      title="确认覆盖 boot.py"
      message="本地项目中的 boot.py 将覆盖设备启动脚本。错误的启动脚本可能导致设备无法正常启动，确认继续同步？"
      confirm-button-text="确认覆盖并同步"
      confirm-button-type="danger"
      @confirm="executeDiffSync"
    />
    <OperationProgressDialog
      :model-value="syncAnalyzing"
      title="分析差异"
      message="正在读取本地哈希和设备同步状态…"
    />
    <OperationProgressDialog
      :model-value="syncing"
      title="差异同步"
      :message="uploadMessage"
      :percentage="uploadProgress"
      cancelable
      :cancel-disabled="uploadCancelling"
      @cancel="cancelUpload"
    />
    <OperationProgressDialog
      :model-value="uploading"
      title="上传项目"
      :message="uploadMessage"
      :percentage="uploadProgress"
      cancelable
      :cancel-disabled="uploadCancelling"
      @cancel="cancelUpload"
    />
    <OperationProgressDialog
      :model-value="clearingDeviceFiles"
      title="清空设备文件"
      message="正在递归删除设备文件并保留 /boot.py…"
    />
  </WorkspacePage>
</template>
