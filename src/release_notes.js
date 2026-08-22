export const releaseNotes = [
  {
    version: "1.0.0",
    date: "2026-08-22",
    title: "首个公开版本",
    summary: "面向 ESP32 系列 MicroPython 开发的浏览器工作台，覆盖固件烧录、文件管理与设备调试。",
    sections: [
      {
        title: "设备开发",
        items: [
          "支持 Web Serial 与 WebREPL 连接 MicroPython 设备。",
          "提供设备文件浏览、编辑、上传、删除与 Python 文件运行。",
          "内置设备信息、Wi-Fi、I²C、GPIO、PWM、RTC 等调试工具。",
        ],
      },
      {
        title: "烧录与终端",
        items: [
          "重新设计固件烧录页面，支持芯片识别、固件选择与烧录参数配置。",
          "常驻底部 REPL 终端，统一显示命令、输出和错误，并支持 Ctrl-C 中断。",
        ],
      },
      {
        title: "工程化",
        items: [
          "新增页面版本徽标和可持续维护的版本更新说明。",
          "使用 Node.js 25、Vue 3 和 Vite 8。",
          "提供 Docker、Nginx 与根目录 Compose 开源部署配置。",
        ],
      },
    ],
  },
]
