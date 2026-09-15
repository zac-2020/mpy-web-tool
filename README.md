# MicroPython 网页工具

这是一个独立的浏览器版 MicroPython 设备工具，使用 Vue 3、Element Plus、Vite、Web Serial 和 WebSocket。

👉 在线演示：[https://mpy.zzaa.fun](https://mpy.zzaa.fun)

## 当前能力

- 通过 Web Serial 连接 USB 串口设备。
- 通过 WebREPL 连接已开启 WebREPL 的 ESP 设备。
- 交互式 MicroPython REPL 终端，支持中断、软复位和清屏。
- 终端常驻页面底部，统一显示工具命令、设备输出和失败信息；敏感字段自动脱敏。
- 载入本地 Python 脚本或编辑代码片段，通过 Raw REPL 执行并查看输出。
- 通过 Raw REPL 浏览、读取、编辑、新建和删除设备文件。
- 通过状态清单预览项目差异，只上传新增和修改文件，并可选择清理设备多余文件。
- 在代码执行器中扫描并选择设备已有的 `.py` 文件运行，输出进入常驻终端并支持 Ctrl-C 中断。
- 使用 `esptool-js` 在浏览器中识别 ESP 芯片、擦除 Flash 和烧录固件。
- 提供设备信息、Wi-Fi 配网、I²C 扫描、GPIO、PWM 和 RTC 时间工具。
- 提供 ADC 采样示波器前端演示，使用模拟读数展示波形及最大值、最小值、平均值，无需连接设备。
- 浏览和编辑设备上的 MicroPython BTree 数据库，支持 UTF-8 与十六进制数据。
- 使用 Vue Router 管理工作区，每个项目工具和调试工具都有独立访问地址。
- 检测 CH9329 多媒体键盘固件，读取和编辑 BTree 预设。
- 设置普通键、修饰键、媒体键、宏、LED 颜色和亮度。
- 复制内置预设为自定义预设、切换预设、删除自定义预设和测试动作。

## 路线图

计划使用 Electron 将现有 Vue 3 应用扩展为桌面版，同时保持网页版独立可用。具体阶段和待办事项见 [TODO.md](./TODO.md)。


## 运行
开发环境使用 Node.js 25，项目根目录提供了 `.nvmrc`。


```bash
npm install
npm run dev
```

允许局域网访问：

```bash
npm run dev -- --host 0.0.0.0
```

使用桌面版 Chrome 或 Edge 打开 Vite 输出的网址。Web Serial 需要安全上下文，`localhost` 可直接使用。


## 版本发布

页面标题旁会显示当前版本，点击版本徽标可查看历次更新说明。版本号由 `package.json` 在构建时自动注入，展示内容维护在 `src/release_notes.js`。

发布新版本时：

1. 使用 `npm version` 同步修改 `package.json` 和锁文件中的版本号。
2. 在 `releaseNotes` 数组顶部添加同版本的更新说明。
3. 运行版本一致性测试和生产构建。

```bash
npm version 0.4.0 --no-git-tag-version
npm test
npm run build
```

## Docker 部署

项目使用 Node.js 25 构建、Nginx 运行的多阶段 Dockerfile。部署服务器只需要 Git、Docker 和 Docker Compose，不需要安装 Node.js。

### 首次部署

```bash
git clone https://gitee.com/zacindex/mpy-web-tool.git
cd mpy-web-tool
docker compose build
docker compose up -d
```

默认监听 `10806` 端口，启动后访问 `http://服务器地址:10806`。

### 更新部署

```bash
git pull --ff-only
docker compose build
docker compose up -d
```

根目录的 `compose.yaml` 会直接调用项目 Dockerfile 构建镜像。常用管理命令：

```bash
docker compose ps
docker compose logs -f
docker compose down
```

> Web Serial 在非本机地址上要求安全上下文。公网使用时应通过 HTTPS 提供页面，否则页面可以打开，但浏览器不会开放串口能力；HTTPS 页面中的 WebREPL 地址也应使用 `wss://`。

### 本地生产构建

```bash
npm run build
```

构建结果位于 `dist/`。

## 差异同步

“设备文件管理”中的差异同步使用本地 SHA-256 和设备 `/mpysync.json` 状态清单，只上传新增或内容发生变化的文件。它不会在每次同步时计算设备全部文件的哈希，以减少 ESP32 扫描时间；如果设备文件曾被其他工具修改而未更新状态清单，可执行“纯净上传”重新建立基线。

项目根目录可选放置 `mpysync.conf`：

```json
{
  "sync_folder": "src",
  "ignore": [
    ".git",
    ".vscode",
    "**/__pycache__/**",
    "*.log"
  ]
}
```

- `sync_folder` 内容映射到设备根目录；省略或留空时同步项目根目录。
- `ignore` 支持 `*`、`?`、`**`，包含 `/` 的规则相对同步目录匹配，不支持 `!` 反选。
- `mpysync.conf` 不会上传；`/mpysync.json` 会显示在设备文件树中。
- 同步预览默认不删除设备多余文件，勾选后才删除；`/boot.py` 不会作为多余文件删除，覆盖时会单独确认。
- 差异分析和确认后的同步各使用一次 Raw REPL 会话，因此一次完整同步会软重启设备两次。

## 使用说明

1. 选择 `Web Serial`，设置波特率为 `115200`，点击“连接设备”并选择串口。
2. 普通 MicroPython 设备可直接使用 REPL 终端与文件管理。
3. CH9329 键盘运行主程序时，在“项目工具”中打开“CH9329 多媒体键盘”。
4. 文件管理会进入 Raw REPL 并停止当前 `main.py`，完成文件操作后点击“软复位运行 main.py”。
5. WebREPL 模式填写设备地址和密码；设备必须提前启用 WebREPL。HTTPS 页面不能连接未加密的 `ws://`，此时请使用本地页面或支持 TLS 的 `wss://` 地址。
6. 固件烧录需要独占 Web Serial 串口，操作前先断开顶部 REPL 连接。

键盘配置请求以 `@cfg ` 开头，普通终端日志不会被误认为配置响应。
