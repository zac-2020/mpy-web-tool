<script setup>
import { computed, onBeforeUnmount, ref, watch } from "vue"
import { useRoute, useRouter } from "vue-router"
import OperationProgressDialog from "../../components/OperationProgressDialog.vue"
import WorkspacePage from "../../components/WorkspacePage.vue"
import { notifyError, notifySuccess, notifyWarning } from "../../services/notification.js"
import { findTool, toolRouteName, tools } from "../../tools/registry.js"

const props = defineProps({ session: { type: Object, required: true }, connected: Boolean })
const route = useRoute()
const router = useRouter()
const initialToolData = ref(null)
const preparedToolId = ref("")
const checkingToolId = ref("")
const checkingProgress = ref(0)
const group = computed(() => route.meta.toolGroup)
const activeTool = computed(() => findTool(route.meta.toolId))
const checkingTool = computed(() => findTool(checkingToolId.value))
const visibleTools = computed(() => tools.filter((tool) => tool.group === group.value))
const groupMeta = computed(() => group.value === "project"
  ? { title: "项目工具", description: "针对特定设备项目提供配置与管理界面。" }
  : { title: "调试工具", description: "检查 MicroPython 设备状态并调试常用硬件功能。" },
)
const toolReady = computed(() => activeTool.value?.group !== "project" || preparedToolId.value === activeTool.value?.id)

let progressTimer
let prepareAttempt = 0

function stopProgress() {
  clearInterval(progressTimer)
  progressTimer = null
}

function startProgress() {
  stopProgress()
  checkingProgress.value = Math.floor(Math.random() * 8) + 4
  progressTimer = setInterval(() => {
    const increment = Math.floor(Math.random() * 9) + 2
    checkingProgress.value = Math.min(92, checkingProgress.value + increment)
  }, 180)
}

function groupRouteName() {
  return `${group.value}-tools`
}

async function prepareTool(tool) {
  if (!props.connected) {
    notifyWarning(
      "当前没有已连接的设备，请先在页面顶部选择连接方式并连接设备后重试。",
      "无法打开项目工具",
    )
    return false
  }

  const attempt = ++prepareAttempt
  checkingToolId.value = tool.id
  initialToolData.value = null
  preparedToolId.value = ""
  startProgress()
  const startedAt = Date.now()
  try {
    const data = await tool.prepare(props.session)
    if (attempt !== prepareAttempt) return false
    const remainingAnimation = 900 - (Date.now() - startedAt)
    if (remainingAnimation > 0) await new Promise((resolve) => setTimeout(resolve, remainingAnimation))
    if (attempt !== prepareAttempt) return false
    stopProgress()
    checkingProgress.value = 100
    initialToolData.value = data
    preparedToolId.value = tool.id
    notifySuccess(`${tool.name} 连接成功`, "项目工具")
    await new Promise((resolve) => setTimeout(resolve, 350))
    return attempt === prepareAttempt
  } catch (error) {
    if (attempt === prepareAttempt) notifyError(error, `${tool.name} 连接失败`)
    return false
  } finally {
    if (attempt === prepareAttempt) {
      stopProgress()
      checkingToolId.value = ""
      if (preparedToolId.value !== tool.id) checkingProgress.value = 0
    }
  }
}

async function openTool(toolId) {
  const tool = findTool(toolId)
  if (!tool || tool.group !== group.value || checkingToolId.value) return
  if (tool.group === "project" && !await prepareTool(tool)) return
  await router.push({ name: toolRouteName(tool) })
}

function closeTool() {
  router.push({ name: groupRouteName() })
}

watch(
  () => [route.meta.toolGroup, route.meta.toolId],
  async ([nextGroup, toolId], [previousGroup] = []) => {
    if (nextGroup !== previousGroup) {
      initialToolData.value = null
      preparedToolId.value = ""
    }
    if (!toolId) {
      initialToolData.value = null
      preparedToolId.value = ""
      return
    }
    const tool = findTool(toolId)
    if (!tool || tool.group !== group.value) {
      await router.replace({ name: groupRouteName() })
      return
    }
    if (tool.group === "project" && preparedToolId.value !== tool.id) {
      const ready = await prepareTool(tool)
      if (!ready && route.meta.toolId === tool.id) await router.replace({ name: groupRouteName() })
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  prepareAttempt += 1
  stopProgress()
})
</script>

<template>
  <WorkspacePage
    :title="activeTool ? activeTool.name : groupMeta.title"
    :description="activeTool ? activeTool.description : groupMeta.description"
  >
    <template #actions>
      <el-space wrap>
        <el-button v-if="activeTool" @click="closeTool">返回工具库</el-button>
        <el-tag type="info">{{ activeTool ? activeTool.protocol : `${visibleTools.length} 个工具` }}</el-tag>
      </el-space>
    </template>

    <OperationProgressDialog
      :model-value="!!checkingTool"
      title="连接项目工具"
      :percentage="checkingProgress"
      :message="checkingProgress === 100 ? '连接成功，正在进入工具…' : '正在软复位设备并读取项目启动信息…'"
    >
      <el-descriptions v-if="checkingTool" :column="1" border size="small">
        <el-descriptions-item label="项目工具">{{ checkingTool.name }}</el-descriptions-item>
        <el-descriptions-item label="设备类型"><code>{{ checkingTool.deviceType }}</code></el-descriptions-item>
        <el-descriptions-item label="通信协议"><code>{{ checkingTool.protocol }}</code></el-descriptions-item>
        <el-descriptions-item label="检测字段"><code>{{ checkingTool.detectionField }}</code></el-descriptions-item>
      </el-descriptions>
    </OperationProgressDialog>

    <RouterView v-slot="{ Component }">
      <component
        :is="Component"
        v-if="!activeTool"
        :tools="visibleTools"
        @open-tool="openTool"
      />
      <component
        :is="Component"
        v-else-if="toolReady && activeTool.group === 'project'"
        class="embedded-tool"
        :session="session"
        :connected="connected"
        :initial-data="initialToolData"
      />
      <component
        :is="Component"
        v-else-if="toolReady"
        class="embedded-tool"
        :session="session"
        :connected="connected"
      />
    </RouterView>
  </WorkspacePage>
</template>
