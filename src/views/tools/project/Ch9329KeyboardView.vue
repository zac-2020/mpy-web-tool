<script setup>
import { computed, ref, watch } from "vue"
import ConfirmDialog from "../../../components/ConfirmDialog.vue"
import { notifyError, notifyInfo, notifySuccess } from "../../../services/notification.js"

const props = defineProps({
  session: { type: Object, required: true },
  connected: Boolean,
  initialData: { type: Object, default: null },
})
const device = ref(props.initialData?.device || null)
const capabilities = ref(props.initialData?.capabilities || null)
const profiles = ref(props.initialData?.profiles || [])
const profile = ref(props.initialData?.profile || null)
const selectedInputId = ref("button_1")
const busy = ref(false)

const inputNames = {
  button_1: "第一排左键",
  button_2: "第一排中键",
  button_3: "第一排右键",
  button_4: "第二排左键",
  button_5: "第二排中键",
  button_6: "第二排右键",
  encoder_press: "旋钮按压",
  encoder_ccw: "旋钮逆时针",
  encoder_cw: "旋钮顺时针",
}

const inputs = computed(() => capabilities.value?.inputs || [])
const selectedBinding = computed(() => profile.value?.bindings[selectedInputId.value] || null)
const buttonInputs = computed(() => inputs.value.filter((inputId) => inputId.startsWith("button_")))

watch(() => props.connected, (connected) => {
  if (!connected) {
    device.value = null
    capabilities.value = null
    profiles.value = []
    profile.value = null
  }
})

async function run(task, success = "操作完成") {
  busy.value = true
  try {
    await task()
    if (success) notifySuccess(success, "CH9329 项目工具")
  } catch (error) {
    notifyError(error, "CH9329 操作失败")
  } finally {
    busy.value = false
  }
}

async function loadProfile(profileId) {
  const data = await props.session.requestConfig("get_profile", { profile_id: profileId })
  profile.value = data.profile
}

function actionTypeChanged(binding) {
  const type = binding.action.type
  if (type === "keyboard") binding.action = { type, keys: [capabilities.value.keys[0]], modifiers: [] }
  else if (type === "media") binding.action = { type, key: capabilities.value.media_keys[0] }
  else if (type === "macro") binding.action = { type, steps: [{ type: "delay", delay_ms: 100 }] }
  else binding.action = { type }
}

function colorText(color) {
  return `#${color.map((value) => value.toString(16).padStart(2, "0")).join("")}`
}

function setColor(binding, value) {
  if (!value) return
  binding.led = [1, 3, 5].map((index) => Number.parseInt(value.slice(index, index + 2), 16))
}

function macroText(binding) {
  return JSON.stringify(binding.action.steps, null, 2)
}

function setMacro(binding, value) {
  try {
    binding.action.steps = JSON.parse(value)
  } catch (_error) {
    notifyError("宏步骤 JSON 格式不正确", "配置校验失败")
  }
}

function duplicateProfile() {
  profile.value = JSON.parse(JSON.stringify(profile.value))
  profile.value.id = ""
  profile.value.readonly = false
  profile.value.name = `${profile.value.name} 副本`
  notifyInfo("已创建本地副本，修改后点击保存", "CH9329 项目工具")
}

function saveProfile() {
  run(async () => {
    const data = await props.session.requestConfig("save_profile", { profile: profile.value }, 8000)
    notifySuccess(`已保存 ${data.profile_id}，设备正在重启，请重新连接`, "CH9329 项目工具")
  }, null)
}

function activateProfile(profileId) {
  run(async () => {
    await props.session.requestConfig("activate_profile", { profile_id: profileId })
  }, "预设已切换，设备正在重启，请重新连接")
}

async function deleteProfile() {
  if (!profile.value || profile.value.readonly) return
  run(async () => {
    await props.session.requestConfig("delete_profile", { profile_id: profile.value.id })
    profile.value = null
    profiles.value = (await props.session.requestConfig("list_profiles")).profiles
  }, "自定义预设已删除")
}

function testAction(binding) {
  run(() => props.session.requestConfig("test_action", { action: binding.action }), "测试动作已发送")
}

function actionSummary(action) {
  if (action.type === "keyboard") return [...(action.modifiers || []), ...(action.keys || [])].join(" + ")
  if (action.type === "media") return action.key
  if (action.type === "macro") return `${action.steps.length} 个步骤`
  return action.type === "led_only" ? "仅灯光" : "无动作"
}
</script>

<template>
  <section class="workspace keyboard-workspace">
    <el-empty v-if="!device" description="设备连接已断开，请返回后重新进入项目工具" :image-size="120">
      <template #image><div class="keyboard-empty-icon">⌨</div></template>
    </el-empty>

    <template v-else>
      <el-card class="device-summary" shadow="never">
        <el-descriptions :column="4" size="small">
          <el-descriptions-item label="设备">{{ device.machine }}</el-descriptions-item>
          <el-descriptions-item label="MicroPython">{{ device.micropython }}</el-descriptions-item>
          <el-descriptions-item label="设备 ID"><code>{{ device.device_id }}</code></el-descriptions-item>
          <el-descriptions-item label="当前预设"><el-tag size="small">{{ device.active_profile }}</el-tag></el-descriptions-item>
        </el-descriptions>
      </el-card>

      <el-row :gutter="12" class="keyboard-layout">
        <el-col :span="5" class="profile-column">
        <el-card class="profile-list" shadow="never">
          <template #header><div class="card-title"><strong>设备预设</strong><el-tag size="small" type="info">{{ profiles.length }}</el-tag></div></template>
          <el-space direction="vertical" alignment="stretch" fill class="profile-options">
            <el-button
              v-for="item in profiles"
              :key="item.id"
              :type="profile?.id === item.id ? 'primary' : ''"
              :plain="profile?.id !== item.id"
              @click="run(() => loadProfile(item.id), '预设已加载')"
            >
              <span>{{ item.name }}</span>
              <small>{{ item.readonly ? '内置' : '自定义' }}{{ item.active ? ' · 当前' : '' }}</small>
            </el-button>
          </el-space>
          <el-divider />
          <el-button class="full-button" :disabled="!profile" @click="duplicateProfile">复制为自定义预设</el-button>
          <ConfirmDialog
            title="确认删除自定义预设"
            :message="`确认删除自定义预设“${profile?.name || ''}”？删除后无法恢复。`"
            confirm-button-text="确认删除"
            confirm-button-type="danger"
            @confirm="deleteProfile"
          >
            <template #reference="{ open }">
              <el-button class="full-button" type="danger" plain :disabled="busy || !profile || profile.readonly" @click="open">删除当前预设</el-button>
            </template>
          </ConfirmDialog>
        </el-card>
        </el-col>

        <el-col v-if="profile" :span="19" class="profile-editor-column">
        <main class="profile-editor">
          <el-card class="profile-heading" shadow="never">
            <el-form label-position="top">
              <el-row :gutter="14" align="bottom" class="profile-form-row">
              <el-col :span="6"><el-form-item label="预设名称"><el-input v-model="profile.name" :disabled="profile.readonly" maxlength="32" /></el-form-item></el-col>
              <el-col :span="11"><el-form-item label="全局亮度"><el-slider v-model="profile.brightness" :disabled="profile.readonly" show-input :show-input-controls="false" /></el-form-item></el-col>
              <el-col :span="7"><el-form-item class="profile-actions">
                <el-button v-if="!profile.readonly" type="primary" :loading="busy" @click="saveProfile">保存到设备</el-button>
                <el-button v-if="profile.id" :disabled="busy || profile.id === device.active_profile" @click="activateProfile(profile.id)">设为当前预设</el-button>
              </el-form-item></el-col>
              </el-row>
            </el-form>
          </el-card>

          <el-row :gutter="12" class="visual-editor">
            <el-col :span="16" class="visual-editor-column">
            <el-card class="keyboard-preview" shadow="never">
              <template #header><div class="card-title"><strong>键盘布局</strong><span>点击按键进行配置</span></div></template>
              <el-row :gutter="12" class="keyboard-board">
                <el-col v-for="inputId in buttonInputs" :key="inputId" :span="8">
                <button
                  :class="['hardware-key', { selected: selectedInputId === inputId }]"
                  :style="{ '--led-color': colorText(profile.bindings[inputId].led) }"
                  @click="selectedInputId = inputId"
                >
                  <i></i><strong>{{ inputNames[inputId] }}</strong><small>{{ actionSummary(profile.bindings[inputId].action) }}</small>
                </button>
                </el-col>
              </el-row>
              <el-row :gutter="10" justify="center" class="encoder-board">
                <el-col v-for="inputId in ['encoder_ccw', 'encoder_press', 'encoder_cw']" :key="inputId" :span="7">
                <button :class="['encoder-action', { selected: selectedInputId === inputId }]" @click="selectedInputId = inputId">
                  <span>{{ inputId === 'encoder_ccw' ? '↶' : inputId === 'encoder_cw' ? '↷' : '●' }}</span>
                  <small>{{ inputNames[inputId] }}</small>
                </button>
                </el-col>
              </el-row>
            </el-card>
            </el-col>

            <el-col :span="8" class="visual-editor-column">
            <el-card v-if="selectedBinding" class="binding-editor" shadow="never">
              <template #header><div class="card-title"><strong>{{ inputNames[selectedInputId] }}</strong><el-tag>{{ actionSummary(selectedBinding.action) }}</el-tag></div></template>
              <el-form label-position="top">
                <el-form-item label="按键灯光">
                  <el-color-picker :model-value="colorText(selectedBinding.led)" :disabled="profile.readonly" @change="setColor(selectedBinding, $event)" />
                </el-form-item>
                <el-form-item label="动作类型">
                  <el-radio-group v-model="selectedBinding.action.type" :disabled="profile.readonly" size="small" @change="actionTypeChanged(selectedBinding)">
                    <el-radio-button v-for="type in capabilities.action_types" :key="type" :value="type">{{ type }}</el-radio-button>
                  </el-radio-group>
                </el-form-item>
                <template v-if="selectedBinding.action.type === 'keyboard'">
                  <el-form-item label="普通按键（最多 6 个）">
                    <el-select v-model="selectedBinding.action.keys" multiple filterable collapse-tags :max-collapse-tags="3" :disabled="profile.readonly">
                      <el-option v-for="key in capabilities.keys" :key="key" :label="key" :value="key" />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="修饰键">
                    <el-select v-model="selectedBinding.action.modifiers" multiple :disabled="profile.readonly">
                      <el-option v-for="modifier in capabilities.modifiers" :key="modifier" :label="modifier" :value="modifier" />
                    </el-select>
                  </el-form-item>
                </template>
                <el-form-item v-else-if="selectedBinding.action.type === 'media'" label="媒体键">
                  <el-select v-model="selectedBinding.action.key" :disabled="profile.readonly">
                    <el-option v-for="key in capabilities.media_keys" :key="key" :label="key" :value="key" />
                  </el-select>
                </el-form-item>
                <el-form-item v-else-if="selectedBinding.action.type === 'macro'" label="宏步骤 JSON">
                  <el-input type="textarea" :rows="9" :model-value="macroText(selectedBinding)" :disabled="profile.readonly" @change="setMacro(selectedBinding, $event)" />
                </el-form-item>
                <el-button class="full-button" @click="testAction(selectedBinding)">测试当前动作</el-button>
              </el-form>
            </el-card>
            </el-col>
          </el-row>
        </main>
        </el-col>
      </el-row>
    </template>
  </section>
</template>
