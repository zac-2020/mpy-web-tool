const DeviceInfoView = () => import("../views/tools/debug/DeviceInfoView.vue")
const AdcOscilloscopeView = () => import("../views/tools/debug/AdcOscilloscopeView.vue")
const BtreeDatabaseView = () => import("../views/tools/debug/BtreeDatabaseView.vue")
const GpioDebuggerView = () => import("../views/tools/debug/GpioDebuggerView.vue")
const I2cScannerView = () => import("../views/tools/debug/I2cScannerView.vue")
const Ch9329KeyboardView = () => import("../views/tools/project/Ch9329KeyboardView.vue")
const PwmDebuggerView = () => import("../views/tools/debug/PwmDebuggerView.vue")
const TimeToolView = () => import("../views/tools/debug/TimeToolView.vue")
const WifiProvisioningView = () => import("../views/tools/debug/WifiProvisioningView.vue")

async function prepareCh9329Keyboard(session) {
  await session.detectProjectFromStartup("ch9329_keyboard")
  const [device, capabilities, profileData] = await Promise.all([
    session.requestConfig("get_device_info"),
    session.requestConfig("get_capabilities"),
    session.requestConfig("list_profiles"),
  ])
  const activeProfile = await session.requestConfig("get_profile", { profile_id: device.active_profile })
  return { device, capabilities, profiles: profileData.profiles, profile: activeProfile.profile }
}

// 每个项目配置工具在这里声明元数据和界面组件。
export const tools = [
  {
    id: "adc-oscilloscope",
    name: "ADC 采样示波器",
    description: "用模拟 ADC 读数演示采样波形和统计值。",
    group: "debug",
    category: "硬件调试",
    deviceType: "无需连接设备",
    protocol: "前端演示",
    demo: true,
    component: AdcOscilloscopeView,
  },
  {
    id: "btree-database",
    name: "BTree 数据库",
    description: "浏览和编辑设备上的 MicroPython BTree 数据库。",
    group: "debug",
    category: "通用工具",
    deviceType: "MicroPython（含 btree 模块）",
    protocol: "Raw REPL / BTree",
    component: BtreeDatabaseView,
  },
  {
    id: "ch9329-keyboard",
    name: "CH9329 多媒体键盘",
    description: "配置按键、旋钮、灯光和设备预设。",
    group: "project",
    category: "项目配置",
    deviceType: "ch9329_keyboard",
    protocol: "cfg",
    detectionField: "ch9329_keyboard",
    prepare: prepareCh9329Keyboard,
    component: Ch9329KeyboardView,
  },
  {
    id: "wifi-provisioning",
    name: "Wi-Fi 配网",
    description: "扫描无线网络，在设备端执行联网命令并读取 IP 地址。",
    group: "debug",
    category: "通用工具",
    deviceType: "ESP32 / ESP8266",
    protocol: "Raw REPL",
    component: WifiProvisioningView,
  },
  {
    id: "device-info",
    name: "设备信息",
    description: "读取芯片、MicroPython、内存和文件系统信息。",
    group: "debug",
    category: "通用工具",
    deviceType: "MicroPython",
    protocol: "Raw REPL",
    component: DeviceInfoView,
  },
  {
    id: "i2c-scanner",
    name: "I²C 扫描",
    description: "配置总线引脚并扫描 I²C 从机地址。",
    group: "debug",
    category: "硬件调试",
    deviceType: "MicroPython",
    protocol: "Raw REPL",
    component: I2cScannerView,
  },
  {
    id: "gpio-debugger",
    name: "GPIO 调试",
    description: "读取 GPIO 输入或设置输出电平。",
    group: "debug",
    category: "硬件调试",
    deviceType: "MicroPython",
    protocol: "Raw REPL",
    component: GpioDebuggerView,
  },
  {
    id: "pwm-debugger",
    name: "PWM 调试",
    description: "设置 PWM 引脚、频率和占空比。",
    group: "debug",
    category: "硬件调试",
    deviceType: "MicroPython",
    protocol: "Raw REPL",
    component: PwmDebuggerView,
  },
  {
    id: "time-tool",
    name: "时间工具",
    description: "读取 RTC、同步电脑时间或执行 NTP 校时。",
    group: "debug",
    category: "通用工具",
    deviceType: "MicroPython",
    protocol: "Raw REPL",
    component: TimeToolView,
  },
]

export function findTool(toolId) {
  return tools.find((tool) => tool.id === toolId)
}

export function toolRouteName(tool) {
  return `${tool.group}-tool-${tool.id}`
}
