<script setup>
import { computed, ref, watch } from "vue"
import { ElMessageBox } from "element-plus"

const props = defineProps({ session: { type: Object, required: true }, connected: Boolean })
const device = ref(null)
const capabilities = ref(null)
const profiles = ref([])
const profile = ref(null)
const selectedInputId = ref("button_1")
const busy = ref(false)
const message = ref("")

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
  message.value = ""
  try {
    await task()
    if (success) message.value = success
  } catch (error) {
    message.value = error.message
  } finally {
    busy.value = false
  }
}

async function detect() {
  await run(async () => {
    const [deviceData, capabilityData, profileData] = await Promise.all([
      props.session.requestConfig("get_device_info"),
      props.session.requestConfig("get_capabilities"),
      props.session.requestConfig("list_profiles"),
    ])
    device.value = deviceData
    capabilities.value = capabilityData
    profiles.value = profileData.profiles
    await loadProfile(deviceData.active_profile)
  }, "已识别 CH9329 多媒体键盘")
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
    message.value = ""
  } catch (_error) {
    message.value = "宏步骤 JSON 格式不正确"
  }
}

function duplicateProfile() {
  profile.value = JSON.parse(JSON.stringify(profile.value))
  profile.value.id = ""
  profile.value.readonly = false
  profile.value.name = `${profile.value.name} 副本`
  message.value = "已创建本地副本，修改后点击保存"
}

function saveProfile() {
  run(async () => {
    const data = await props.session.requestConfig("save_profile", { profile: profile.value }, 8000)
    message.value = `已保存 ${data.profile_id}，设备正在重启，请重新连接`
  }, null)
}

function activateProfile(profileId) {
  run(async () => {
    await props.session.requestConfig("activate_profile", { profile_id: profileId })
  }, "预设已切换，设备正在重启，请重新连接")
}

async function deleteProfile() {
  if (!profile.value || profile.value.readonly) return
  try {
    await ElMessageBox.confirm(`确认删除 ${profile.value.name}？`, "删除自定义预设", { type: "warning" })
  } catch (_error) {
    return
  }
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
    <el-empty v-if="!device" description="连接键盘后读取设备中的 BTree 配置" :image-size="120">
      <template #image><div class="keyboard-empty-icon">⌨</div></template>
      <el-button type="primary" :disabled="!connected" :loading="busy" @click="detect">检测 CH9329 键盘</el-button>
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

      <div class="keyboard-layout">
        <el-card class="profile-list" shadow="never">
          <template #header><div class="card-title"><strong>设备预设</strong><el-tag size="small" type="info">{{ profiles.length }}</el-tag></div></template>
          <div class="profile-options">
            <el-button
              v-for="item in profiles"
              :key="item.id"
              :type="profile?.id === item.id ? 'primary' : ''"
              :plain="profile?.id !== item.id"
              @click="loadProfile(item.id)"
            >
              <span>{{ item.name }}</span>
              <small>{{ item.readonly ? '内置' : '自定义' }}{{ item.active ? ' · 当前' : '' }}</small>
            </el-button>
          </div>
          <el-divider />
          <el-button class="full-button" :disabled="!profile" @click="duplicateProfile">复制为自定义预设</el-button>
          <el-button class="full-button" type="danger" plain :disabled="!profile || profile.readonly" @click="deleteProfile">删除当前预设</el-button>
        </el-card>

        <main v-if="profile" class="profile-editor">
          <el-card class="profile-heading" shadow="never">
            <el-form inline label-position="top">
              <el-form-item label="预设名称"><el-input v-model="profile.name" :disabled="profile.readonly" maxlength="32" /></el-form-item>
              <el-form-item label="全局亮度"><el-slider v-model="profile.brightness" :disabled="profile.readonly" show-input :show-input-controls="false" /></el-form-item>
              <el-form-item class="profile-actions">
                <el-button v-if="!profile.readonly" type="primary" :loading="busy" @click="saveProfile">保存到设备</el-button>
                <el-button v-if="profile.id" :disabled="busy || profile.id === device.active_profile" @click="activateProfile(profile.id)">设为当前预设</el-button>
              </el-form-item>
            </el-form>
          </el-card>

          <div class="visual-editor">
            <el-card class="keyboard-preview" shadow="never">
              <template #header><div class="card-title"><strong>键盘布局</strong><span>点击按键进行配置</span></div></template>
              <div class="keyboard-board">
                <button
                  v-for="inputId in buttonInputs"
                  :key="inputId"
                  :class="['hardware-key', { selected: selectedInputId === inputId }]"
                  :style="{ '--led-color': colorText(profile.bindings[inputId].led) }"
                  @click="selectedInputId = inputId"
                >
                  <i></i><strong>{{ inputNames[inputId] }}</strong><small>{{ actionSummary(profile.bindings[inputId].action) }}</small>
                </button>
              </div>
              <div class="encoder-board">
                <button v-for="inputId in ['encoder_ccw', 'encoder_press', 'encoder_cw']" :key="inputId" :class="['encoder-action', { selected: selectedInputId === inputId }]" @click="selectedInputId = inputId">
                  <span>{{ inputId === 'encoder_ccw' ? '↶' : inputId === 'encoder_cw' ? '↷' : '●' }}</span>
                  <small>{{ inputNames[inputId] }}</small>
                </button>
              </div>
            </el-card>

            <el-card v-if="selectedBinding" class="binding-editor" shadow="never">
              <template #header><div class="card-title"><strong>{{ inputNames[selectedInputId] }}</strong><el-tag>{{ actionSummary(selectedBinding.action) }}</el-tag></div></template>
              <el-form label-position="top">
                <el-form-item label="按键灯光">
                  <el-color-picker :model-value="colorText(selectedBinding.led)" :disabled="profile.readonly" @change="setColor(selectedBinding, $event)" />
                </el-form-item>
                <el-form-item label="动作类型">
                  <el-select v-model="selectedBinding.action.type" :disabled="profile.readonly" @change="actionTypeChanged(selectedBinding)">
                    <el-option v-for="type in capabilities.action_types" :key="type" :label="type" :value="type" />
                  </el-select>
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
          </div>
        </main>
      </div>
    </template>
    <el-alert v-if="message" class="panel-alert" :title="message" type="info" show-icon :closable="false" />
  </section>
</template>
