<script setup>
import { computed, ref, watch } from "vue"
import { ElMessageBox } from "element-plus"
import { FileService } from "../services/file_service.js"

const props = defineProps({ session: { type: Object, required: true }, connected: Boolean })
const path = ref("/")
const entries = ref([])
const selectedPath = ref("")
const content = ref("")
const uploadInput = ref(null)
const busy = ref(false)
const message = ref("")
const service = computed(() => new FileService(props.session))

watch(() => props.connected, (connected) => {
  if (!connected) {
    entries.value = []
    selectedPath.value = ""
  }
})

function joinPath(base, name) {
  return base === "/" ? `/${name}` : `${base}/${name}`
}

async function run(task, success = "操作完成") {
  busy.value = true
  message.value = ""
  try {
    await task()
    message.value = success
  } catch (error) {
    message.value = error.message
  } finally {
    busy.value = false
  }
}

function refresh() {
  return run(async () => {
    entries.value = await service.value.list(path.value)
  }, `已读取 ${path.value}`)
}

function openEntry(entry) {
  if (entry.type === "dir") {
    path.value = joinPath(path.value, entry.name)
    refresh()
    return
  }
  selectedPath.value = joinPath(path.value, entry.name)
  run(async () => {
    content.value = await service.value.read(selectedPath.value)
  }, `已打开 ${selectedPath.value}`)
}

function goUp() {
  if (path.value === "/") return
  const parts = path.value.split("/").filter(Boolean)
  parts.pop()
  path.value = `/${parts.join("/")}` || "/"
  refresh()
}

function save() {
  if (!selectedPath.value) return
  run(() => service.value.write(selectedPath.value, content.value), `已保存 ${selectedPath.value}`)
}

async function createFile() {
  let name
  try {
    name = (await ElMessageBox.prompt("请输入要创建的文件名", "新建文件", { inputPlaceholder: "main.py" })).value
  } catch (_error) {
    return
  }
  selectedPath.value = joinPath(path.value, name)
  content.value = ""
  save()
}

async function createDirectory() {
  let name
  try {
    name = (await ElMessageBox.prompt("请输入要创建的目录名", "新建目录", { inputPlaceholder: "lib" })).value
  } catch (_error) {
    return
  }
  run(async () => {
    await service.value.mkdir(joinPath(path.value, name))
    entries.value = await service.value.list(path.value)
  }, `已创建 ${name}`)
}

function chooseUpload() {
  uploadInput.value?.click()
}

function uploadFiles(event) {
  const files = [...event.target.files]
  if (!files.length) return
  run(async () => {
    for (const file of files) {
      await service.value.writeBytes(joinPath(path.value, file.name), new Uint8Array(await file.arrayBuffer()))
    }
    entries.value = await service.value.list(path.value)
    event.target.value = ""
  }, `已上传 ${files.length} 个文件`)
}

function downloadSelected() {
  if (!selectedPath.value) return
  run(async () => {
    const bytes = await service.value.readBytes(selectedPath.value)
    const link = document.createElement("a")
    link.href = URL.createObjectURL(new Blob([bytes]))
    link.download = selectedPath.value.split("/").pop()
    link.click()
    URL.revokeObjectURL(link.href)
  }, `已下载 ${selectedPath.value}`)
}

async function removeEntry(entry) {
  try {
    await ElMessageBox.confirm(`确认删除 ${entry.name}？空目录才能删除。`, "删除设备文件", { type: "warning" })
  } catch (_error) {
    return
  }
  run(async () => {
    await service.value.remove(joinPath(path.value, entry.name), entry.type === "dir")
    entries.value = await service.value.list(path.value)
  }, `已删除 ${entry.name}`)
}
</script>

<template>
  <section class="workspace file-workspace">
    <header class="workspace-toolbar">
      <el-button :disabled="!connected || busy || path === '/'" @click="goUp">上一级</el-button>
      <el-tag class="path-tag" effect="plain"><code>{{ path }}</code></el-tag>
      <el-button type="primary" :disabled="!connected" :loading="busy" @click="refresh">刷新</el-button>
      <el-button :disabled="!connected || busy" @click="createFile">新建文件</el-button>
      <el-button :disabled="!connected || busy" @click="createDirectory">新建目录</el-button>
      <el-button :disabled="!connected || busy" @click="chooseUpload">上传文件</el-button>
      <input ref="uploadInput" class="hidden-input" type="file" multiple @change="uploadFiles" />
      <el-button type="warning" plain :disabled="!connected || busy" @click="session.softReset()">软复位运行 main.py</el-button>
    </header>
    <el-alert class="raw-repl-alert" title="文件操作会临时进入 Raw REPL 并停止 main.py；完成后请软复位设备。" type="warning" show-icon :closable="false" />
    <div class="file-grid">
      <el-card class="file-list" shadow="never" body-class="file-list-body">
        <template #header><div class="card-title"><strong>设备文件</strong><span>{{ entries.length }} 项</span></div></template>
        <el-table :data="entries" height="100%" empty-text="连接后点击刷新读取设备文件" @row-dblclick="openEntry">
          <el-table-column width="46"><template #default="scope">{{ scope.row.type === 'dir' ? '📁' : '📄' }}</template></el-table-column>
          <el-table-column prop="name" label="名称"><template #default="scope"><el-link :underline="false" @click="openEntry(scope.row)">{{ scope.row.name }}</el-link></template></el-table-column>
          <el-table-column label="大小" width="90"><template #default="scope">{{ scope.row.type === 'file' ? `${scope.row.size} B` : '目录' }}</template></el-table-column>
          <el-table-column width="70"><template #default="scope"><el-button link type="danger" @click.stop="removeEntry(scope.row)">删除</el-button></template></el-table-column>
        </el-table>
      </el-card>
      <el-card class="editor" shadow="never">
        <template #header>
          <div class="editor-title">
            <code>{{ selectedPath || '未选择文件' }}</code>
            <div><el-button :disabled="!selectedPath || busy" @click="downloadSelected">下载</el-button><el-button type="primary" :disabled="!selectedPath" :loading="busy" @click="save">保存</el-button></div>
          </div>
        </template>
        <el-input v-model="content" type="textarea" resize="none" spellcheck="false" :disabled="!selectedPath" />
      </el-card>
    </div>
    <el-alert v-if="message" class="panel-alert" :title="message" type="info" show-icon :closable="false" />
  </section>
</template>
