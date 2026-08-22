<script setup>
import { computed, ref } from "vue"

const props = defineProps({ session: { type: Object, required: true }, connected: Boolean })

const ssid = ref("")
const password = ref("")
const networks = ref([])
const result = ref(null)
const busy = ref(false)
const message = ref("")

const connectedToWifi = computed(() => result.value?.connected === true)

// 从 Raw REPL 标准输出中提取工具返回的 JSON 数据。
function parseResult(output) {
  const marker = "__MPY_WIFI__"
  const line = output.split(/\r?\n/).find((item) => item.startsWith(marker))
  if (!line) throw new Error("设备没有返回有效的配网结果")
  return JSON.parse(line.slice(marker.length))
}

// 扫描设备附近的无线网络，并按信号强度排序。
async function scan() {
  busy.value = true
  message.value = ""
  try {
    const output = await props.session.executeRaw(`import network, json
wlan = network.WLAN(network.STA_IF)
wlan.active(True)
items = []
for item in wlan.scan():
    items.append({"ssid": item[0].decode("utf-8", "ignore"), "rssi": item[3], "channel": item[2]})
items.sort(key=lambda item: item["rssi"], reverse=True)
print("__MPY_WIFI__" + json.dumps(items))`)
    networks.value = parseResult(output)
    message.value = `扫描完成，共发现 ${networks.value.length} 个网络`
  } catch (error) {
    message.value = error.message
  } finally {
    busy.value = false
  }
}

// 在设备端执行一次 Wi-Fi 连接，并读取连接状态与网络参数。
async function connectWifi() {
  if (!ssid.value) return
  busy.value = true
  message.value = ""
  result.value = null
  try {
    const output = await props.session.executeRaw(`import network, time, json
wlan = network.WLAN(network.STA_IF)
wlan.active(True)
if wlan.isconnected():
    wlan.disconnect()
wlan.connect(${JSON.stringify(ssid.value)}, ${JSON.stringify(password.value)})
for _ in range(40):
    if wlan.isconnected():
        break
    time.sleep_ms(250)
print("__MPY_WIFI__" + json.dumps({"connected": wlan.isconnected(), "status": wlan.status(), "ifconfig": wlan.ifconfig() if wlan.isconnected() else None}))`)
    result.value = parseResult(output)
    message.value = connectedToWifi.value ? "设备已连接 Wi-Fi" : `连接失败，状态码：${result.value.status}`
  } catch (error) {
    message.value = error.message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <el-scrollbar>
    <el-row justify="center">
      <el-col :xs="24" :sm="20" :md="14" :lg="10">
        <el-space direction="vertical" alignment="stretch" fill size="large">
          <el-alert
            title="配网命令通过 Raw REPL 执行，会暂停当前 main.py；配网完成后可在顶部执行软复位。"
            type="warning"
            show-icon
            :closable="false"
          />

          <el-card shadow="never">
            <template #header><strong>Wi-Fi 配网</strong></template>
            <el-form label-position="top" @submit.prevent="connectWifi">
              <el-form-item label="无线网络">
                <el-select
                  v-model="ssid"
                  filterable
                  allow-create
                  default-first-option
                  placeholder="选择扫描结果或直接输入 SSID"
                >
                  <el-option
                    v-for="network in networks"
                    :key="`${network.ssid}-${network.channel}`"
                    :label="`${network.ssid || '隐藏网络'}（${network.rssi} dBm）`"
                    :value="network.ssid"
                  />
                </el-select>
              </el-form-item>
              <el-form-item label="Wi-Fi 密码">
                <el-input v-model="password" type="password" show-password autocomplete="new-password" />
              </el-form-item>
              <el-space wrap>
                <el-button :disabled="!connected" :loading="busy" @click="scan">扫描网络</el-button>
                <el-button type="primary" native-type="submit" :disabled="!connected || !ssid" :loading="busy">连接 Wi-Fi</el-button>
              </el-space>
            </el-form>
          </el-card>

          <el-result
            v-if="result"
            :icon="connectedToWifi ? 'success' : 'error'"
            :title="connectedToWifi ? '连接成功' : '连接失败'"
            :sub-title="connectedToWifi ? `IP 地址：${result.ifconfig[0]}` : `设备状态码：${result.status}`"
          >
            <template v-if="connectedToWifi" #extra>
              <el-descriptions :column="1" border>
                <el-descriptions-item label="IP 地址">{{ result.ifconfig[0] }}</el-descriptions-item>
                <el-descriptions-item label="子网掩码">{{ result.ifconfig[1] }}</el-descriptions-item>
                <el-descriptions-item label="网关">{{ result.ifconfig[2] }}</el-descriptions-item>
                <el-descriptions-item label="DNS">{{ result.ifconfig[3] }}</el-descriptions-item>
              </el-descriptions>
            </template>
          </el-result>

          <el-alert v-if="message" :title="message" type="info" show-icon :closable="false" />
        </el-space>
      </el-col>
    </el-row>
  </el-scrollbar>
</template>
