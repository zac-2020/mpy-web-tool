<script setup>
import { reactive, ref, watch } from "vue"
import ConfirmDialog from "../../../components/ConfirmDialog.vue"
import { BtreeService, hexToText, normalizeHex, textToHex } from "../../../services/btree_service.js"
import { FileService } from "../../../services/file_service.js"
import { notifyError, notifySuccess } from "../../../services/notification.js"

const props = defineProps({ session: { type: Object, required: true }, connected: Boolean })
const database = new BtreeService(props.session)
const files = new FileService(props.session)
const path = ref("")
const openedPath = ref("")
const records = ref([])
const cursor = ref("")
const hasMore = ref(false)
const busy = ref(false)
const displayMode = ref("text")
const fileDialogVisible = ref(false)
const selectedFile = ref(null)
const treeKey = ref(0)
const editorVisible = ref(false)
const editor = reactive({ originalKey: "", key: "", value: "", mode: "text" })
const treeProps = { label: "label", children: "children", isLeaf: "leaf" }

watch(() => props.connected, (connected) => {
  if (!connected) clearDatabase()
})

function clearDatabase() {
  openedPath.value = ""
  records.value = []
  cursor.value = ""
  hasMore.value = false
}

function pathChanged() {
  if (path.value !== openedPath.value) clearDatabase()
}

async function loadRecords(reset = false) {
  if (!props.connected || busy.value) return
  busy.value = true
  try {
    const target = reset ? path.value.trim() : openedPath.value
    const page = await database.list(target, reset ? "" : cursor.value)
    openedPath.value = target
    records.value = reset ? page.records : [...records.value, ...page.records]
    cursor.value = page.nextCursor
    hasMore.value = page.hasMore
    if (reset) path.value = target
    notifySuccess(`已读取 ${records.value.length} 条记录`, "BTree 数据库")
  } catch (error) {
    if (reset) clearDatabase()
    notifyError(error, "BTree 读取失败")
  } finally {
    busy.value = false
  }
}

async function reloadOpenedDatabase() {
  const page = await database.list(openedPath.value)
  records.value = page.records
  cursor.value = page.nextCursor
  hasMore.value = page.hasMore
}

async function reloadAfterWrite() {
  try {
    await reloadOpenedDatabase()
  } catch (error) {
    notifyError(error, "记录已写入，但列表刷新失败")
  }
}

function preview(hex) {
  if (displayMode.value === "hex") return hex
  try {
    const text = hexToText(hex)
    return JSON.stringify(text).slice(1, -1)
  } catch (_error) {
    return hex
  }
}

function isBinary(hex) {
  if (displayMode.value === "hex") return false
  try {
    hexToText(hex)
    return false
  } catch (_error) {
    return true
  }
}

function shortKey(hex) {
  const value = preview(hex)
  return value.length > 40 ? `${value.slice(0, 40)}…` : value
}

function openAdd() {
  Object.assign(editor, { originalKey: "", key: "", value: "", mode: displayMode.value })
  editorVisible.value = true
}

function openEdit(record) {
  let mode = displayMode.value
  if (mode === "text") {
    try {
      hexToText(record.keyHex)
      hexToText(record.valueHex)
    } catch (_error) {
      mode = "hex"
    }
  }
  Object.assign(editor, {
    originalKey: record.keyHex,
    key: mode === "text" ? hexToText(record.keyHex) : record.keyHex,
    value: mode === "text" ? hexToText(record.valueHex) : record.valueHex,
    mode,
  })
  editorVisible.value = true
}

function changeEditorMode(mode) {
  if (mode === editor.mode) return
  try {
    editor.key = mode === "hex" ? textToHex(editor.key) : hexToText(editor.key)
    editor.value = mode === "hex" ? textToHex(editor.value) : hexToText(editor.value)
    editor.mode = mode
  } catch (_error) {
    notifyError("当前数据不是有效的 UTF-8，请继续使用十六进制编辑", "无法切换格式")
  }
}

async function saveRecord() {
  if (busy.value) return
  busy.value = true
  try {
    const keyHex = editor.mode === "text" ? textToHex(editor.key) : normalizeHex(editor.key, false)
    const valueHex = editor.mode === "text" ? textToHex(editor.value) : normalizeHex(editor.value)
    if (!keyHex) throw new Error("键不能为空")
    if (editor.originalKey) await database.update(openedPath.value, editor.originalKey, valueHex)
    else await database.insert(openedPath.value, keyHex, valueHex)
    editorVisible.value = false
    notifySuccess(editor.originalKey ? "记录已修改" : "记录已新增", "BTree 数据库")
    await reloadAfterWrite()
  } catch (error) {
    notifyError(error, "BTree 写入失败")
  } finally {
    busy.value = false
  }
}

async function deleteRecord(record) {
  if (busy.value) return
  busy.value = true
  try {
    await database.remove(openedPath.value, record.keyHex)
    notifySuccess("记录已删除", "BTree 数据库")
    await reloadAfterWrite()
  } catch (error) {
    notifyError(error, "BTree 删除失败")
  } finally {
    busy.value = false
  }
}

function openFileDialog() {
  selectedFile.value = null
  treeKey.value += 1
  fileDialogVisible.value = true
}

async function loadDeviceNode(node, resolve) {
  const parent = node.level === 0 ? "/" : node.data.path
  try {
    const entries = await files.list(parent)
    entries.sort((left, right) => left.type === right.type
      ? left.name.localeCompare(right.name, "zh-CN")
      : left.type === "dir" ? -1 : 1)
    resolve(entries.map((entry) => {
      const entryPath = parent === "/" ? `/${entry.name}` : `${parent}/${entry.name}`
      return { ...entry, id: entryPath, path: entryPath, label: entry.name, leaf: entry.type === "file" }
    }))
  } catch (error) {
    notifyError(error, `读取 ${parent} 失败`)
    resolve([])
  }
}

function chooseNode(data) {
  selectedFile.value = data.type === "file" ? data : null
}

function useSelectedFile() {
  if (!selectedFile.value) return
  path.value = selectedFile.value.path
  pathChanged()
  fileDialogVisible.value = false
}
</script>

<template>
  <section class="btree-tool">
    <el-alert
      title="数据库操作通过 Raw REPL 执行，会暂停当前 main.py；完成后可从顶部软复位恢复设备程序。"
      type="warning"
      :closable="false"
      show-icon
    />

    <el-card class="btree-card" shadow="never">
      <template #header>
        <div class="btree-toolbar">
          <el-input v-model="path" placeholder="设备数据库绝对路径，例如 /config.db" :disabled="busy" @input="pathChanged">
            <template #prepend>数据库</template>
          </el-input>
          <el-button :disabled="!connected || busy" @click="openFileDialog">浏览设备</el-button>
          <el-button type="primary" :disabled="!connected || busy || !path.trim()" :loading="busy && !openedPath" @click="loadRecords(true)">打开</el-button>
          <el-button :disabled="!openedPath || busy" @click="loadRecords(true)">刷新</el-button>
          <el-button type="success" :disabled="!openedPath || busy" @click="openAdd">新增记录</el-button>
          <el-radio-group v-model="displayMode" :disabled="busy">
            <el-radio-button value="text">UTF-8</el-radio-button>
            <el-radio-button value="hex">十六进制</el-radio-button>
          </el-radio-group>
        </div>
      </template>

      <el-empty v-if="!openedPath" description="选择设备上的 BTree 数据库文件并打开" />
      <template v-else>
        <div class="btree-summary">
          <el-tag effect="plain"><code>{{ openedPath }}</code></el-tag>
          <el-text type="info">已加载 {{ records.length }} 条{{ hasMore ? '，数据库中还有更多记录' : '' }}</el-text>
        </div>
        <div class="btree-table-wrap">
        <el-table :data="records" height="100%" empty-text="数据库中没有记录" row-key="keyHex">
          <el-table-column label="键" min-width="260">
            <template #default="{ row }">
              <div class="btree-cell"><el-tag v-if="isBinary(row.keyHex)" size="small" type="warning">HEX</el-tag><code>{{ preview(row.keyHex) }}</code></div>
            </template>
          </el-table-column>
          <el-table-column label="值" min-width="380">
            <template #default="{ row }">
              <div class="btree-cell"><el-tag v-if="isBinary(row.valueHex)" size="small" type="warning">HEX</el-tag><code>{{ preview(row.valueHex) }}</code></div>
            </template>
          </el-table-column>
          <el-table-column label="大小" width="110" align="right">
            <template #default="{ row }">{{ row.keyHex.length / 2 }} / {{ row.valueHex.length / 2 }} B</template>
          </el-table-column>
          <el-table-column label="操作" width="150" fixed="right">
            <template #default="{ row }">
              <el-button type="primary" link :disabled="busy" @click="openEdit(row)">修改</el-button>
              <ConfirmDialog
                title="确认删除 BTree 记录"
                :message="`将永久删除键“${shortKey(row.keyHex)}”，此操作无法恢复。`"
                confirm-button-text="确认删除"
                confirm-button-type="danger"
                @confirm="deleteRecord(row)"
              >
                <template #reference="{ open }"><el-button type="danger" link :disabled="busy" @click="open">删除</el-button></template>
              </ConfirmDialog>
            </template>
          </el-table-column>
        </el-table>
        </div>
        <div class="btree-footer">
          <el-button v-if="hasMore" :loading="busy" :disabled="busy" @click="loadRecords(false)">加载更多</el-button>
          <el-text v-else type="info">已到数据库末尾</el-text>
        </div>
      </template>
    </el-card>

    <el-dialog v-model="fileDialogVisible" title="选择设备数据库文件" width="680px" append-to-body>
      <el-tree
        :key="treeKey"
        lazy
        :load="loadDeviceNode"
        :props="treeProps"
        node-key="id"
        highlight-current
        :expand-on-click-node="false"
        @node-click="chooseNode"
      >
        <template #default="{ data }">
          <span class="btree-tree-node"><span>{{ data.type === 'dir' ? '📁' : '📄' }} {{ data.label }}</span><small v-if="data.type === 'file'">{{ data.size }} B</small></span>
        </template>
      </el-tree>
      <template #footer>
        <el-text type="info">{{ selectedFile?.path || '请选择一个文件' }}</el-text>
        <el-button @click="fileDialogVisible = false">取消</el-button>
        <el-button type="primary" :disabled="!selectedFile" @click="useSelectedFile">选择</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="editorVisible" :title="editor.originalKey ? '修改 BTree 记录' : '新增 BTree 记录'" width="680px" append-to-body :close-on-click-modal="false">
      <el-form label-position="top">
        <el-form-item label="编辑格式">
          <el-radio-group :model-value="editor.mode" @change="changeEditorMode">
            <el-radio-button value="text">UTF-8 文本</el-radio-button>
            <el-radio-button value="hex">十六进制</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="键">
          <el-input v-model="editor.key" type="textarea" :rows="3" :disabled="!!editor.originalKey || busy" :placeholder="editor.mode === 'hex' ? '偶数位十六进制' : '键不能为空'" />
        </el-form-item>
        <el-form-item label="值">
          <el-input v-model="editor.value" type="textarea" :rows="8" :disabled="busy" :placeholder="editor.mode === 'hex' ? '偶数位十六进制，可留空' : '可留空'" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button :disabled="busy" @click="editorVisible = false">取消</el-button>
        <el-button type="primary" :loading="busy" @click="saveRecord">{{ editor.originalKey ? '保存修改' : '新增记录' }}</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<style scoped>
.btree-tool { display: flex; height: 100%; min-width: 0; min-height: 0; flex-direction: column; gap: 12px; }
.btree-card { display: flex; min-height: 0; flex: 1; flex-direction: column; }
.btree-card :deep(.el-card__body) { display: flex; min-height: 0; flex: 1; flex-direction: column; }
.btree-toolbar { display: flex; align-items: center; gap: 8px; }
.btree-toolbar .el-input { min-width: 360px; flex: 1; }
.btree-summary, .btree-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.btree-summary { margin-bottom: 10px; }
.btree-table-wrap { min-height: 0; flex: 1; }
.btree-footer { justify-content: center; min-height: 42px; padding-top: 10px; }
.btree-cell { display: flex; min-width: 0; align-items: flex-start; gap: 7px; }
.btree-cell code { overflow: hidden; text-overflow: ellipsis; white-space: pre-wrap; overflow-wrap: anywhere; }
.btree-tree-node { display: flex; width: 100%; min-width: 0; justify-content: space-between; gap: 12px; padding-right: 8px; }
.btree-tree-node small { flex: none; color: var(--muted); }
</style>
