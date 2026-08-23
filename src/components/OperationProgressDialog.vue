<script setup>
import { computed, onBeforeUnmount, ref, watch } from "vue"
import { nextRandomProgress } from "./operation_progress.js"

const props = defineProps({
  modelValue: Boolean,
  title: { type: String, default: "处理中" },
  message: { type: String, default: "请稍候…" },
  percentage: Number,
  status: { type: String, default: "" },
  cancelable: Boolean,
  cancelDisabled: Boolean,
})

const emit = defineEmits(["update:modelValue", "cancel"])
const randomPercentage = ref(0)
const displayedPercentage = computed(() => props.percentage ?? randomPercentage.value)
const progressStatus = computed(() => props.status || (displayedPercentage.value >= 100 ? "success" : undefined))
const messageType = computed(() => {
  if (progressStatus.value === "success") return "success"
  if (progressStatus.value === "exception") return "danger"
  if (progressStatus.value === "warning") return "warning"
  return "info"
})
let randomTimer

watch(
  () => [props.modelValue, props.percentage],
  ([visible, percentage]) => {
    clearInterval(randomTimer)
    if (!visible || percentage != null) return
    randomPercentage.value = nextRandomProgress(0)
    randomTimer = setInterval(() => {
      randomPercentage.value = nextRandomProgress(randomPercentage.value)
      if (randomPercentage.value >= 95) clearInterval(randomTimer)
    }, 400)
  },
  { immediate: true },
)

onBeforeUnmount(() => clearInterval(randomTimer))
</script>

<template>
  <el-dialog
    :model-value="modelValue"
    :title="title"
    width="max(420px, 40%)"
    append-to-body
    align-center
    destroy-on-close
    :show-close="false"
    :close-on-click-modal="false"
    :close-on-press-escape="false"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <el-space class="operation-progress-content" direction="vertical" alignment="stretch" fill size="large">
      <el-progress
        :percentage="displayedPercentage"
        :status="progressStatus"
        :duration="2"
        :stroke-width="20"
        text-inside
        striped
        striped-flow
      />
      <el-row justify="center">
        <el-text :type="messageType">{{ message }}</el-text>
      </el-row>
    </el-space>
    <template v-if="cancelable" #footer>
      <el-button type="danger" plain :disabled="cancelDisabled" @click="emit('cancel')">中止</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.operation-progress-content { width: 100%; }
</style>
