import assert from "node:assert/strict"
import test from "node:test"

import { DeviceSession } from "../src/services/device_session.js"
import { FileService } from "../src/services/file_service.js"
import { WebReplTransport } from "../src/transports/webrepl.js"
import { parseToolResult, resultStatement } from "../src/services/raw_tool.js"

const encoder = new TextEncoder()

class FakeTransport {
  constructor() {
    this.writes = []
    this.onData = () => {}
    this.onDisconnect = () => {}
  }

  async connect() {}
  async disconnect() {}
  async write(data) { this.writes.push(data) }
}

class RawReplTransport extends FakeTransport {
  constructor() {
    super()
    this.state = "friendly"
  }

  async write(data) {
    this.writes.push(data)
    const bytes = typeof data === "string" ? encoder.encode(data) : data
    if (bytes.length === 2 && bytes[0] === 13 && bytes[1] === 1) {
      this.state = "raw"
      queueMicrotask(() => this.onData(encoder.encode("raw REPL; CTRL-B to exit\r\n>")))
    } else if (bytes.length === 1 && bytes[0] === 4 && this.state === "raw") {
      this.state = "ready"
      queueMicrotask(() => this.onData(encoder.encode("MPY: soft reboot\r\nraw REPL; CTRL-B to exit\r\n>")))
    } else if (bytes.length === 1 && bytes[0] === 4 && this.state === "ready") {
      this.state = "done"
      queueMicrotask(() => this.onData(encoder.encode("OKhello\r\n\x04\x04>")))
    }
  }
}

class BatchRawReplTransport extends FakeTransport {
  constructor() {
    super()
    this.commandIndex = 0
  }

  async write(data) {
    await super.write(data)
    const bytes = typeof data === "string" ? encoder.encode(data) : data
    if (bytes.length === 2 && bytes[0] === 13 && bytes[1] === 1) {
      queueMicrotask(() => this.onData(encoder.encode("raw REPL; CTRL-B to exit\r\n>")))
    } else if (bytes.length === 1 && bytes[0] === 4 && this.commandIndex < 2) {
      this.commandIndex += 1
      queueMicrotask(() => this.onData(encoder.encode(`OK${this.commandIndex}\r\n\x04\x04>`)))
    }
  }
}

class ProjectStartupTransport extends FakeTransport {
  async write(data) {
    await super.write(data)
    const bytes = typeof data === "string" ? encoder.encode(data) : data
    if (bytes.length === 1 && bytes[0] === 4) {
      queueMicrotask(() => this.onData(encoder.encode("MPY: soft reboot\r\nproject: ch9329_")))
      queueMicrotask(() => this.onData(encoder.encode("keyboard\r\nready\r\n")))
    }
  }
}

test("配置协议按 id 解析 @cfg 响应", async () => {
  const session = new DeviceSession()
  const transport = new FakeTransport()
  await session.connect(transport)
  const request = session.requestConfig("get_device_info")
  const sent = transport.writes[0]
  const id = JSON.parse(sent.slice(5)).id
  session.handleBytes(encoder.encode(`startup log\r\n@cfg {"id":${id},"ok":1,"data":{"machine":"ESP32C3"}}\r\n`))
  assert.deepEqual(await request, { machine: "ESP32C3" })
})

test("配置协议把设备错误转换为异常", async () => {
  const session = new DeviceSession()
  const transport = new FakeTransport()
  await session.connect(transport)
  const request = session.requestConfig("unknown")
  const sent = transport.writes[0]
  const id = JSON.parse(sent.slice(5)).id
  session.handleBytes(encoder.encode(`@cfg {"id":${id},"ok":0,"error":"unsupported_request_type"}\n`))
  await assert.rejects(request, /unsupported_request_type/)
})

test("文件列表解析 Raw REPL 标记结果", async () => {
  const session = {
    async executeRaw(code) {
      assert.match(code, /os\.ilistdir/)
      return '__MPY_JSON__[{"name":"main.py","type":"file","size":42}]\r\n'
    },
  }
  const files = await new FileService(session).list("/")
  assert.deepEqual(files, [{ name: "main.py", type: "file", size: 42 }])
})

test("Raw REPL 使用官方控制序列并解析标准输出", async () => {
  const session = new DeviceSession()
  const transport = new RawReplTransport()
  await session.connect(transport)
  assert.equal(await session.executeRaw("print('hello')"), "hello\r\n")
  assert.deepEqual([...transport.writes[0]], [13, 3])
  assert.deepEqual([...transport.writes[1]], [13, 1])
  assert.deepEqual([...transport.writes.at(-1)], [2])
})

test("批量 Raw REPL 连续执行命令后只软复位一次", async () => {
  const session = new DeviceSession()
  const transport = new BatchRawReplTransport()
  await session.connect(transport)

  const output = await session.executeRawBatch(async (execute) => [
    await execute("print(1)"),
    await execute("print(2)"),
  ])

  assert.deepEqual(output, ["1\r\n", "2\r\n"])
  assert.equal(transport.writes.filter((item) => item instanceof Uint8Array && item.length === 2 && item[1] === 1).length, 1)
  assert.equal(transport.writes.filter((item) => item instanceof Uint8Array && item.length === 1 && item[0] === 2).length, 1)
  assert.equal(transport.writes.filter((item) => item instanceof Uint8Array && item.length === 1 && item[0] === 4).length, 3)
  assert.deepEqual([...transport.writes.at(-1)], [4])
})

test("项目检测通过软复位启动日志识别跨数据块标识", async () => {
  const session = new DeviceSession()
  const transport = new ProjectStartupTransport()
  await session.connect(transport)

  const output = await session.detectProjectFromStartup("ch9329_keyboard", 100)

  assert.match(output, /ch9329_keyboard/)
  assert.deepEqual([...transport.writes[0]], [13, 3])
  assert.deepEqual([...transport.writes[1]], [4])
})

test("项目检测在启动日志没有目标标识时明确失败", async () => {
  const session = new DeviceSession()
  await session.connect(new FakeTransport())
  await assert.rejects(
    session.detectProjectFromStartup("ch9329_keyboard", 120),
    /启动日志中未识别到项目标识 ch9329_keyboard/,
  )
})

test("WebREPL 使用密码握手并以文本帧发送终端控制字符", async () => {
  const originalWebSocket = globalThis.WebSocket
  class FakeWebSocket {
    static OPEN = 1
    static endpoint = ""

    constructor(endpoint) {
      FakeWebSocket.endpoint = endpoint
      this.readyState = FakeWebSocket.OPEN
      this.sent = []
      queueMicrotask(() => this.onmessage({ data: encoder.encode("Password: ").buffer }))
    }

    send(data) {
      this.sent.push(data)
      if (data === "secret\r") {
        queueMicrotask(() => this.onmessage({ data: encoder.encode("WebREPL connected\r\n>>> ").buffer }))
      }
    }

    close() {}
  }
  globalThis.WebSocket = FakeWebSocket
  try {
    const transport = new WebReplTransport()
    await transport.connect({ url: "192.168.1.2:9000", password: "secret" })
    await transport.write(new Uint8Array([3]))
    assert.equal(FakeWebSocket.endpoint, "ws://192.168.1.2:9000/")
    assert.equal(transport.socket.sent[0], "secret\r")
    assert.equal(transport.socket.sent[1], "\x03")
  } finally {
    globalThis.WebSocket = originalWebSocket
  }
})

test("通用工具解析带标记的 Raw REPL JSON 结果", () => {
  assert.deepEqual(parseToolResult('log\r\n__MPY_TOOL__{"value":1}\r\n'), { value: 1 })
  assert.equal(resultStatement("data"), 'print("__MPY_TOOL__" + json.dumps(data))')
})
test("断开连接会立即终止所有等待中的请求", async () => {
  const session = new DeviceSession()
  await session.connect(new FakeTransport())

  const collected = session.collectUntil(() => false, 60000)
  const configured = session.requestConfig("device_info", {}, 60000)
  const collectedAssertion = assert.rejects(collected, /连接已断开/)
  const configuredAssertion = assert.rejects(configured, /连接已断开/)

  await session.disconnect()
  await Promise.all([collectedAssertion, configuredAssertion])
  assert.equal(session.collectors.size, 0)
  assert.equal(session.configRequests.size, 0)
})

test("Raw REPL 执行期间拒绝普通终端写入", async () => {
  const session = new DeviceSession()
  await session.connect(new RawReplTransport())

  const execution = session.executeRaw("print('hello')")
  await new Promise((resolve) => setTimeout(resolve, 0))
  await assert.rejects(session.write("unexpected"), /Raw REPL/)
  assert.equal(await execution, "hello\r\n")
  await session.write("allowed")
})

test("文件上传使用临时文件和较大的分块", async () => {
  const commands = []
  const progress = []
  const session = {
    async executeRaw(code) {
      commands.push(code)
      return ""
    },
  }
  const bytes = new Uint8Array(9000)
  await new FileService(session).writeBytes("/main.py", bytes, (written, total) => progress.push([written, total]))

  const chunks = commands.filter((command) => command.includes("unhexlify"))
  assert.equal(chunks.length, 3)
  assert.match(commands[0], /main\.py\.mpy-upload/)
  assert.match(commands.at(-1), /os\.rename/)
  assert.match(commands.at(-1), /main\.py/)
  assert.deepEqual(progress, [[4096, 9000], [8192, 9000], [9000, 9000]])
})

test("文件上传终端日志自动格式化文件大小", async () => {
  const logs = []
  const session = {
    async executeRaw(_code, options) {
      if (options?.displayCode) logs.push(options.displayCode)
      return ""
    },
  }

  await new FileService(session).writeBytes("/main.py", new Uint8Array(1536))

  assert.match(logs[0], /1\.5 KB/)
  assert.match(logs[1], /1\.5 KB \/ 1\.5 KB/)
})

test("中止文件上传会停止后续分块并清理临时文件", async () => {
  const commands = []
  const controller = new AbortController()
  const session = {
    async executeRaw(code) {
      commands.push(code)
      if (code.includes("unhexlify")) controller.abort()
      return ""
    },
  }

  await assert.rejects(
    new FileService(session).writeBytes("/main.py", new Uint8Array(9000), undefined, controller.signal),
    { name: "AbortError" },
  )
  assert.equal(commands.filter((command) => command.includes("unhexlify")).length, 1)
  assert.ok(!commands.some((command) => command.includes("os.rename")))
  assert.match(commands.at(-1), /os\.remove/)
})

test("批量创建项目目录只发送一次设备命令", async () => {
  const commands = []
  const session = { async executeRaw(code) { commands.push(code); return "" } }
  await new FileService(session).ensureDirectories(["/lib", "/lib/drivers"])

  assert.equal(commands.length, 1)
  assert.match(commands[0], /\/lib\/drivers/)
})

test("文件读取拒绝无效十六进制响应", async () => {
  const session = { async executeRaw() { return "__MPY_HEX__0xz1" } }
  await assert.rejects(new FileService(session).readBytes("/bad.bin"), /无效的文件数据/)
})

test("一键清空设备文件时保留根目录 boot.py", async () => {
  const session = {
    async executeRaw(code, options) {
      assert.ok(code.includes("q=='/boot.py'"))
      assert.ok(code.includes("os.remove(q)"))
      assert.ok(code.includes("reversed(dirs)"))
      assert.equal(options.label, "清空设备文件")
      return '__MPY_CLEAR__{"removed":["/main.py","/lib/a.py","/lib/"],"failed":[]}'
    },
  }
  const result = await new FileService(session).clearDeviceFiles()
  assert.equal(result.removed.length, 3)
  assert.deepEqual(result.failed, [])
})

test("WebREPL 拒绝非 WebSocket 地址", async () => {
  const transport = new WebReplTransport()
  await assert.rejects(
    transport.connect({ url: "https://device.local", password: "" }),
    /仅支持 ws:\/\//,
  )
})

test("终端活动记录工具命令、脱敏字段和执行结果", async () => {
  const session = new DeviceSession()
  const transport = new FakeTransport()
  const activities = []
  session.onActivity((activity) => activities.push(activity))
  await session.connect(transport)

  const request = session.requestConfig("wifi_connect", { password: "top-secret" })
  const id = JSON.parse(transport.writes[0].slice(5)).id
  assert.equal(activities[0].type, "command")
  assert.doesNotMatch(activities[0].content, /top-secret/)
  assert.match(activities[0].content, /••••••/)

  session.handleBytes(encoder.encode(`@cfg {"id":${id},"ok":1,"data":{}}\r\n`))
  await request
  assert.equal(activities.at(-1).type, "success")
  assert.equal(activities.at(-1).label, "配置")
})

test("递归扫描设备中的 py 和 mpy 文件并排序", async () => {
  const session = {
    async executeRaw(code, options) {
      assert.match(code, /while stack/)
      assert.match(code, /endswith\('\.py'\)/)
      assert.match(code, /endswith\('\.mpy'\)/)
      assert.equal(options.label, "扫描设备可运行文件")
      return '__MPY_FILES__["/lib/z.mpy","/main.py","/apps/a.py"]\r\n'
    },
  }
  assert.deepEqual(
    await new FileService(session).listRunnableFiles("/"),
    ["/apps/a.py", "/lib/z.mpy", "/main.py"],
  )
})

test("设备文件清理模块缓存后可选择调用入口函数", async () => {
  class FriendlyTransport extends FakeTransport {
    async write(data) {
      await super.write(data)
      if (data instanceof Uint8Array && data.length === 3 && data[1] === 3) {
        queueMicrotask(() => this.onData(encoder.encode("KeyboardInterrupt\r\n>>> ")))
      }
    }
  }

  const session = new DeviceSession()
  const transport = new FriendlyTransport()
  const activities = []
  session.onActivity((activity) => activities.push(activity))
  await session.connect(transport)

  await session.executeFile("/debug/a.mpy")
  const command = transport.writes.at(-1)
  assert.equal(typeof command, "string")
  assert.match(command, /sys\.modules\.pop\('debug\.a',None\)/)
  assert.match(command, /sys\.modules\.pop\('debug',None\)/)
  assert.match(command, /from debug import a/)
  assert.equal(activities[0].type, "command")
  assert.equal(activities.at(-1).type, "success")

  await session.executeFile("/debug/a.mpy", "start")
  assert.match(transport.writes.at(-1), /from debug import a;a\.start\(\)\r$/)

  await session.executeFile("/demo1.py", "launch")
  assert.match(transport.writes.at(-1), /import demo1;demo1\.launch\(\)\r$/)
})

test("设备文件运行拒绝无效模块路径和非 py、mpy 文件", async () => {
  const session = new DeviceSession()
  await assert.rejects(session.executeFile("main.py"), /有效的设备模块文件/)
  await assert.rejects(session.executeFile("/bad-name.mpy"), /有效的设备模块文件/)
  await assert.rejects(session.executeFile("/firmware.bin"), /有效的设备模块文件/)
  await assert.rejects(session.executeFile("/main.py", "start()"), /有效的入口函数名/)
})
test("差异同步递归读取设备文件和状态清单", async () => {
  const session = {
    async executeRaw(code, options) {
      assert.match(code, /while stack/)
      assert.match(code, /__MPY_SYNC_ENTRY__/)
      assert.match(code, /mpysync\.json/)
      assert.equal(options.label, "读取差异同步状态")
      return [
        '__MPY_SYNC_ENTRY__{"path":"/lib","type":"dir","size":0}',
        '__MPY_SYNC_ENTRY__{"path":"/lib/a.py","type":"file","size":12}',
        '__MPY_SYNC_MANIFEST__{"version":1,"files":{"lib/a.py":{"size":12,"sha256":"abc"}}}',
      ].join("\r\n")
    },
  }

  const snapshot = await new FileService(session).scanSyncState()

  assert.deepEqual(snapshot.entries, [
    { path: "/lib", type: "dir", size: 0 },
    { path: "/lib/a.py", type: "file", size: 12 },
  ])
  assert.equal(snapshot.manifestStatus, "valid")
  assert.equal(snapshot.manifest.files["lib/a.py"].sha256, "abc")
})

test("差异同步区分缺失和损坏的设备状态清单", async () => {
  const missing = new FileService({
    async executeRaw() { return "__MPY_SYNC_MANIFEST__\r\n" },
  })
  const invalid = new FileService({
    async executeRaw() { return "__MPY_SYNC_MANIFEST__not-json\r\n" },
  })

  assert.equal((await missing.scanSyncState()).manifestStatus, "missing")
  assert.equal((await invalid.scanSyncState()).manifestStatus, "invalid")
})

test("状态清单通过临时文件原子替换并可安全失效", async () => {
  const commands = []
  const session = {
    async executeRaw(code) {
      commands.push(code)
      return ""
    },
  }
  const service = new FileService(session)

  await service.writeSyncManifest({ version: 1, files: { "main.py": { size: 3, sha256: "abc" } } })
  await service.deleteSyncManifest()

  assert.ok(commands.some((code) => code.includes("mpysync.json.mpy-upload")))
  assert.ok(commands.some((code) => code.includes("os.rename") && code.includes("mpysync.json")))
  assert.match(commands.at(-1), /os\.remove/)
  assert.match(commands.at(-1), /mpysync\.json/)
})

test("差异同步批量删除时先删文件再按深度删除目录", async () => {
  const session = {
    async executeRaw(code) {
      assert.ok(code.indexOf("/lib/a.py") < code.indexOf("/lib/sub"))
      assert.match(code, /reversed\(dirs\)/)
      return '__MPY_SYNC_REMOVE__{"removed":["/lib/a.py","/lib/sub","/lib"],"failed":[]}'
    },
  }

  const result = await new FileService(session).removeSyncEntries([
    { path: "/lib", type: "dir" },
    { path: "/lib/sub", type: "dir" },
    { path: "/lib/a.py", type: "file" },
  ])

  assert.equal(result.removed.length, 3)
})
