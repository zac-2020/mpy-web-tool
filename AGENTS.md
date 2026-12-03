# 项目开发与维护规则

## 1. 核心红线

- **仅面向桌面浏览器**：页面最小宽度按桌面端设计（`min-width: 800px`），不要添加移动端专用 UI、响应式堆叠布局、移动端抽屉菜单或移动端断点。
- **不主动做运行时验证**：未经用户明确要求，不启动开发服务器、浏览器或进行页面运行时验证。自动化测试（`npm test`）和生产构建（`npm run build`）仍可正常执行。
- **按改动范围执行验证**：纯视觉的小型 CSS 修改（如颜色、边框、间距）无需运行自动化测试或生产构建；涉及组件逻辑、模板结构、布局行为或构建配置时仍需正常验证。

---

## 2. 工作台布局与 UI 规范

- **固定视口三段式壳层（`src/App.vue`）**：
  - `html` / `body` / `#app` 高度固定 `100%` 且外层不滚动，滚动只发生在工作区内部面板与终端视口中。
  - 顶栏（`topbar`）常驻连接状态与全局操作；主体支持左侧分组导航（样式 1）或顶栏水平导航（样式 2）；右侧通过垂直 `el-splitter` 分为上方工作区视图（最小高度 `240px`）与下方常驻设备终端（`TerminalPanel` + 代码执行器）。
  - **页面跳转与工具切换不得自动收起设备终端**，路由 `meta` 中禁止设置 `collapseTerminal: true`。
- **工作区与工具容器层次**：
  - 顶层工作区页面统一使用 `src/components/WorkspacePage.vue`（提供标题栏、`#actions` 操作区和 `overflow: hidden` 的主体容器）。
  - **工具子视图禁止重复套用 `WorkspacePage`**：`src/views/tools/ToolGroupView.vue` 已统一渲染工具标题、协议标签与“返回工具库”按钮，并为子组件注入 `.embedded-tool`（`height: 100%; min-height: 0`）。
  - 工具子视图根节点应使用 `<el-scrollbar>`（或多栏卡片内部独立滚动），确保上下分栏拖拽缩放时内容可滚动且不撑破外层布局。
- **组件导入与交互反馈**：
  - Element Plus 组件已由 `unplugin-vue-components` 配置自动按需导入，模板中直接使用 `<el-button>`、`<el-form>` 等，无需手动 `import`。
  - 全局提示统一使用 `src/services/notification.js`（`notifySuccess` / `notifyError` / `notifyWarning` / `notifyInfo`），自动遵循用户的通知位置与停留时长设置，禁止直接裸调 `ElNotification` / `ElMessage` 或 `window.alert`。
  - 危险操作确认统一复用 `src/components/ConfirmDialog.vue`；耗时握手或阶段性进度统一复用 `src/components/OperationProgressDialog.vue`。
- **双主题与样式变量（`src/styles.css`）**：
  - 颜色、背景、边框、阴影优先复用现有语义化 CSS 变量（`--surface*`、`--border*`、`--text-*`、`--muted`、`--accent*`）。
  - 如需新增视觉变量，必须在 `src/styles.css` 中同时定义 `:root`（浅色）与 `html.dark`（深色）两组值，禁止在组件内硬编码仅适配单色主题的颜色值。

---

## 3. 设备会话与代码分层

- **单一连接管理**：
  - USB 串口（`WebSerialTransport`）与 `WebREPL` 连接由 `App.vue` 持有的单例 `DeviceSession`（`src/services/device_session.js`）统一管理并向下注入，任何子页面或工具**禁止私自创建串口/WebSocket 连接实例**。
  - 需要独占底层串口的流程（如 `esptool-js` 烧录）必须通过 `App.vue` 传入的 `acquireSerialPort` / `releaseSerialPort` 释放并接管串口。
- **业务逻辑下沉到 `src/services/`**：
  - 复杂的设备通信协议、文件差异计算、二进制/编码转换、数据统计等逻辑，应抽离为**不依赖 Vue 响应式和浏览器 DOM** 的纯 JS 模块放在 `src/services/`（兼顾 Node 环境单测与后续 Electron 桌面版共享业务层）。
  - `.vue` 视图组件专注于表单绑定、`busy` 互斥锁控制、错误捕获与界面展示。
- **断连清理与安全脱敏**：
  - 持有已读取设备状态的工具视图应 `watch(() => props.connected, ...)`，在设备断开时及时清空过期的设备数据或编辑态。
  - 拼接到 MicroPython 代码中的用户输入必须经过 `JSON.stringify(...)` 转义，防止引号或换行注入破坏脚本。
  - 涉及密码、Wi-Fi 密钥等敏感字段的命令，必须确保经 `DeviceSession` 脱敏或传入脱敏后的 `displayCode`，禁止将明文密钥输出到底部终端日志或写入未授权存储。

---

## 4. 新增「调试工具」与「项目工具」指南

### 4.1 统一注册机制

1. **唯一注册入口**：在 `src/tools/registry.js` 的 `tools` 数组中添加工具配置。`src/router/routes.js` 和 `ToolListView.vue` 会根据 `group` 自动挂载 `/tools/<group>/<id>` 独立路由（路由名 `${group}-tool-${id}`）并渲染工具卡片，**无需手动修改路由表或侧边栏菜单**。
2. **字段要求**：
   - `id`：kebab-case 唯一标识（直接作为 URL 子路径）。
   - `group`：`"debug"`（调试工具）或 `"project"`（项目工具）。
   - `name`、`description`、`category`（如 `"硬件调试"` / `"通用工具"` / `"项目配置"`）、`deviceType`、`protocol`：用于工具库卡片与工作区头部标签展示。
   - `demo: true`（可选）：标记无需连接设备即可体验的纯前端演示工具。
   - `component`：**必须直接使用动态导入箭头函数** `() => import("../views/tools/<group>/XxxView.vue")`，**禁止**使用 `defineAsyncComponent` 包装（`test/router.test.js` 有强制校验）。

### 4.2 调试工具规范（`group: "debug"`）

适用场景：面向通用 MicroPython 设备的硬件调试、系统检测、文件系统或数据库维护。

- **文件位置**：`src/views/tools/debug/XxxView.vue`。
- **标准 Props**：`defineProps({ session: { type: Object, required: true }, connected: Boolean })`。
- **进入与交互**：点击卡片直接进入界面，不主动软复位设备；除 `demo: true` 工具外，执行按钮须绑定 `:disabled="!connected"` 与 `:loading="busy"`。
- **通信与结果解析**：
  - 单次操作调用 `session.executeRaw(code, { label, displayCode })`；多步连续操作调用 `session.executeRawBatch(task)` 复用同一次 Raw REPL 会话，减少设备软复位次数。
  - 设备端 Python 代码统一使用 `src/services/raw_tool.js` 的 `resultStatement(expr)` 输出带 `__MPY_TOOL__` 前缀的 JSON，前端使用 `parseToolResult(output)` 提取结果，避免启动打印或杂讯干扰解析。
- **风险告知**：若工具执行会中断正在运行的 `main.py`（Raw REPL 特性），或涉及引脚电平/总线接线风险（如 GPIO、PWM、I²C），需在视图顶部放置常驻 `<el-alert :closable="false" show-icon>` 说明。

### 4.3 项目工具规范（`group: "project"`）

适用场景：针对刷有特定项目固件的设备，提供配套图形化参数配置与预设管理。

- **文件位置**：`src/views/tools/project/XxxView.vue`。
- **准入检测与预加载**：
  - 注册项必须声明 `detectionField`（设备启动标识字符串）和异步函数 `prepare(session)`。
  - 用户点击卡片或通过 URL 直达时，`ToolGroupView.vue` 会自动检查 `connected`、弹出连接进度弹窗并调用 `prepare(session)`：标准流程是先调用 `await session.detectProjectFromStartup("<detectionField>")` 软复位设备并校验启动日志标识，随后拉取设备能力与当前配置并返回初始数据包。未连接或识别失败会自动报错并退回工具库列表。
- **标准 Props**：
  ```js
  defineProps({
    session: { type: Object, required: true },
    connected: Boolean,
    initialData: { type: Object, default: null },
  })
  ```
  组件使用 `initialData` 初始化本地状态，并在 `props.connected` 变为 `false` 时清空设备状态。
- **运行时通信协议**：
  - 设备主程序正常运行期间，优先使用非侵入式的行级配置协议 `session.requestConfig(type, payload, timeoutMs)`（向串口发送 `@cfg {"type":...,"id":...}`，匹配设备输出的 `@cfg {"id":...,"ok":1,"data":...}`），避免进入 Raw REPL 中断设备主循环。

---

## 5. 测试、构建与版本发布

- **运行环境**：Node.js `>=25 <26`（见 `.nvmrc`），全仓使用原生 ESM（`"type": "module"`）。
- **单元测试（`test/*.test.js`）**：
  - 使用 Node 内置 `node:test` 与 `node:assert/strict`，不引入第三方测试运行器。
  - 新增 `src/services/` 服务模块时应同步编写单元测试；新增或调整工具注册项后运行 `npm test`，确保 `test/router.test.js` 的路由唯一性与组件懒加载断言全部通过。
- **构建与发版**：
  - 生产构建执行 `npm run build`（自动先运行 `sync:firmware` 生成固件目录清单，再执行 `vite build`）。
  - `package.json` 的 `version` 是唯一版本号来源（构建时注入 `__APP_VERSION__`）。升级版本号（`npm version x.y.z --no-git-tag-version`）时，必须在 `src/release_notes.js` 的 `releaseNotes` 数组顶部同步新增同版本的更新说明（`test/release_notes.test.js` 强制校验首位版本号一致且日期从新到旧排列）。
- **版本更新记录（`src/release_notes.js`）编写规范**：
  - **只写面向用户的内容**：聚焦功能的新增/变更、界面与使用体验区别、用户可感知的 Bug 修复。
  - **禁止写入仓库与工程维护细节**：不得记录 `.gitignore`/`.dockerignore`、Docker/Compose 构建配置、Nginx/服务器底层配置细节、CI/CD 流水线、同步脚本实现、目录结构重构、依赖版本号、单元测试等与终端用户使用无关的改动。若底层配置改动解决了用户可感知的问题（如页面刷新 404 或旧版缓存），只从用户使用现象与结果的角度描述。
