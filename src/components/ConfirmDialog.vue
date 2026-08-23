<script setup>
import { ref } from "vue"

defineProps({
  title: { type: String, default: "操作确认" },
  message: { type: String, required: true },
  confirmButtonText: { type: String, default: "确认" },
  confirmButtonType: { type: String, default: "primary" },
})

const emit = defineEmits(["confirm"])
const visible = ref(false)

function confirm() {
  visible.value = false
  emit("confirm")
}
</script>

<template>
  <slot name="reference" :open="() => visible = true" />
  <el-dialog
    v-model="visible"
    :title="title"
    width="420px"
    append-to-body
    :close-on-click-modal="false"
  >
    <el-text>{{ message }}</el-text>
    <template #footer>
      <el-button @click="visible = false">取消</el-button>
      <el-button :type="confirmButtonType" @click="confirm">{{ confirmButtonText }}</el-button>
    </template>
  </el-dialog>
</template>
