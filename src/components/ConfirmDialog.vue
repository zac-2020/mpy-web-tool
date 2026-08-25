<script setup>
import { computed, ref } from "vue"
import { preferences } from "../preferences.js"

defineProps({
  title: { type: String, default: "操作确认" },
  message: { type: String, required: true },
  confirmButtonText: { type: String, default: "确认" },
  confirmButtonType: { type: String, default: "primary" },
})

const emit = defineEmits(["confirm"])
const visible = ref(false)
const confirmationText = ref("")
const confirmationRequired = computed(() => preferences.confirmTextRequired)

function open() {
  confirmationText.value = ""
  visible.value = true
}

defineExpose({ open })

function confirm() {
  if (confirmationRequired.value && confirmationText.value !== "确认") return
  visible.value = false
  emit("confirm")
}
</script>

<template>
  <slot name="reference" :open="open" />
  <el-dialog
    v-model="visible"
    :title="title"
    width="420px"
    append-to-body
    :close-on-click-modal="false"
  >
    <el-text>{{ message }}</el-text>
    <el-form-item v-if="confirmationRequired" label="请输入“确认”继续">
      <el-input
        v-model="confirmationText"
        autocomplete="off"
        placeholder="确认"
        @keyup.enter="confirm"
      />
    </el-form-item>
    <template #footer>
      <el-button @click="visible = false">取消</el-button>
      <el-button
        :type="confirmButtonType"
        :disabled="confirmationRequired && confirmationText !== '确认'"
        @click="confirm"
      >
        {{ confirmButtonText }}
      </el-button>
    </template>
  </el-dialog>
</template>
