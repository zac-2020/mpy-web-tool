<script setup>
import { computed } from "vue"

const props = defineProps({
  modelValue: Boolean,
  title: { type: String, default: "处理中" },
  message: { type: String, default: "请稍候…" },
  percentage: { type: Number, default: 0 },
  status: { type: String, default: "" },
  indeterminate: Boolean,
})

const emit = defineEmits(["update:modelValue"])
const progressStatus = computed(() => props.status || (!props.indeterminate && props.percentage >= 100 ? "success" : undefined))
const messageType = computed(() => {
  if (progressStatus.value === "success") return "success"
  if (progressStatus.value === "exception") return "danger"
  if (progressStatus.value === "warning") return "warning"
  return "info"
})
</script>

<template>
  <el-dialog
    :model-value="modelValue"
    :title="title"
    width="min(520px, calc(100vw - 24px))"
    append-to-body
    align-center
    destroy-on-close
    :show-close="false"
    :close-on-click-modal="false"
    :close-on-press-escape="false"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <el-space direction="vertical" alignment="stretch" fill size="large">
      <slot />
      <el-progress
        :percentage="percentage"
        :status="progressStatus"
        :indeterminate="indeterminate"
        :duration="2"
        :stroke-width="12"
        striped
        striped-flow
      />
      <el-text :type="messageType">{{ message }}</el-text>
    </el-space>
  </el-dialog>
</template>
