<script setup>
import { computed, ref, watch } from "vue"

const props = defineProps({
  modelValue: Boolean,
  plan: { type: Object, default: null },
})
const emit = defineEmits(["update:modelValue", "execute"])
const deleteExtras = ref(false)
const visible = computed({
  get: () => props.modelValue,
  set: (value) => emit("update:modelValue", value),
})
const extraCount = computed(() => (
  (props.plan?.extraFiles.length || 0) + (props.plan?.extraDirectories.length || 0)
))
const rows = computed(() => {
  if (!props.plan) return []
  return [
    ...props.plan.added.map((item) => ({ ...item, change: "新增", changeType: "success" })),
    ...props.plan.modified.map((item) => ({ ...item, change: "修改", changeType: "warning" })),
    ...props.plan.extraFiles.map((item) => ({ ...item, change: "设备多余", changeType: "danger" })),
    ...props.plan.extraDirectories.map((item) => ({ ...item, change: "设备多余目录", changeType: "danger" })),
    ...props.plan.protectedFiles.map((item) => ({ ...item, change: "保留", changeType: "info" })),
  ]
})
const canExecute = computed(() => (
  (props.plan?.uploads.length || 0) > 0
  || (deleteExtras.value && extraCount.value > 0)
))

watch(
  () => props.modelValue,
  (value) => {
    if (value) deleteExtras.value = false
  },
)

function execute() {
  if (!canExecute.value) return
  emit("execute", deleteExtras.value)
}
</script>

<template>
  <el-dialog
    v-model="visible"
    title="差异同步预览"
    width="70%"
    append-to-body
    :close-on-click-modal="false"
  >
    <el-space v-if="plan" direction="vertical" alignment="stretch" fill size="large">
      <el-alert
        v-if="!plan.manifestValid"
        type="warning"
        :closable="false"
        show-icon
        title="设备没有有效的同步状态清单，本次将覆盖上传全部本地文件并建立新清单。"
      />
      <el-space wrap>
        <el-tag type="success">新增 {{ plan.added.length }}</el-tag>
        <el-tag type="warning">修改 {{ plan.modified.length }}</el-tag>
        <el-tag type="info">未变化 {{ plan.unchanged.length }}</el-tag>
        <el-tag type="danger">设备多余 {{ extraCount }}</el-tag>
        <el-tag v-if="plan.protectedFiles.length" type="info">保护文件 {{ plan.protectedFiles.length }}</el-tag>
      </el-space>

      <el-table :data="rows" max-height="420" empty-text="没有需要展示的差异">
        <el-table-column label="状态" width="120">
          <template #default="{ row }">
            <el-tag :type="row.changeType" effect="plain">{{ row.change }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="path" label="设备路径" min-width="360" show-overflow-tooltip />
        <el-table-column prop="size" label="大小" width="110" />
      </el-table>

      <el-checkbox v-if="extraCount" v-model="deleteExtras">
        删除设备多余文件和目录
      </el-checkbox>
      <el-text v-if="plan.hasBootChange" type="warning">
        本地 boot.py 将覆盖设备启动脚本，执行前还需要单独确认。
      </el-text>
    </el-space>

    <template #footer>
      <el-button @click="visible = false">取消</el-button>
      <el-button type="primary" :disabled="!canExecute" @click="execute">开始同步</el-button>
    </template>
  </el-dialog>
</template>

