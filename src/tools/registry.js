import { defineAsyncComponent } from "vue"

const DeviceInfoPanel = defineAsyncComponent(() => import("../components/DeviceInfoPanel.vue"))
const GpioPanel = defineAsyncComponent(() => import("../components/GpioPanel.vue"))
const I2cScannerPanel = defineAsyncComponent(() => import("../components/I2cScannerPanel.vue"))
const KeyboardPanel = defineAsyncComponent(() => import("../components/KeyboardPanel.vue"))
const PwmPanel = defineAsyncComponent(() => import("../components/PwmPanel.vue"))
const TimePanel = defineAsyncComponent(() => import("../components/TimePanel.vue"))
const WifiPanel = defineAsyncComponent(() => import("../components/WifiPanel.vue"))

// 每个项目配置工具在这里声明元数据和界面组件。
export const tools = [
  {
    id: "ch9329-keyboard",
    name: "CH9329 多媒体键盘",
    description: "配置按键、旋钮、灯光和设备预设。",
    category: "项目配置",
    deviceType: "ch9329_keyboard",
    protocol: "cfg",
    component: KeyboardPanel,
  },
  {
    id: "wifi-provisioning",
    name: "Wi-Fi 配网",
    description: "扫描无线网络，在设备端执行联网命令并读取 IP 地址。",
    category: "通用工具",
    deviceType: "ESP32 / ESP8266",
    protocol: "Raw REPL",
    component: WifiPanel,
  },
  {
    id: "device-info",
    name: "设备信息",
    description: "读取芯片、MicroPython、内存和文件系统信息。",
    category: "通用工具",
    deviceType: "MicroPython",
    protocol: "Raw REPL",
    component: DeviceInfoPanel,
  },
  {
    id: "i2c-scanner",
    name: "I²C 扫描",
    description: "配置总线引脚并扫描 I²C 从机地址。",
    category: "硬件调试",
    deviceType: "MicroPython",
    protocol: "Raw REPL",
    component: I2cScannerPanel,
  },
  {
    id: "gpio-debugger",
    name: "GPIO 调试",
    description: "读取 GPIO 输入或设置输出电平。",
    category: "硬件调试",
    deviceType: "MicroPython",
    protocol: "Raw REPL",
    component: GpioPanel,
  },
  {
    id: "pwm-debugger",
    name: "PWM 调试",
    description: "设置 PWM 引脚、频率和占空比。",
    category: "硬件调试",
    deviceType: "MicroPython",
    protocol: "Raw REPL",
    component: PwmPanel,
  },
  {
    id: "time-tool",
    name: "时间工具",
    description: "读取 RTC、同步电脑时间或执行 NTP 校时。",
    category: "通用工具",
    deviceType: "MicroPython",
    protocol: "Raw REPL",
    component: TimePanel,
  },
]

export function findTool(toolId) {
  return tools.find((tool) => tool.id === toolId)
}
