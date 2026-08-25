import assert from "node:assert/strict"
import test from "node:test"
import { WebSerialTransport } from "../src/transports/web_serial.js"

function createPort(info = {}) {
  let finishRead
  const reader = {
    read() { return new Promise((resolve) => { finishRead = resolve }) },
    async cancel() { finishRead?.({ value: undefined, done: true }) },
    releaseLock() {},
  }
  const writer = {
    async write() {},
    releaseLock() {},
  }
  return {
    openedWith: null,
    closed: false,
    signals: [],
    readable: { getReader: () => reader },
    writable: { getWriter: () => writer },
    getInfo() { return info },
    async open(options) { this.openedWith = options; this.closed = false },
    async close() { this.closed = true },
    async setSignals(signals) { this.signals.push(signals) },
  }
}

async function withSerialApi(callback) {
  const original = Object.getOwnPropertyDescriptor(globalThis.navigator, "serial")
  const requestedPort = createPort()
  let requestCount = 0
  Object.defineProperty(globalThis.navigator, "serial", {
    configurable: true,
    value: {
      async requestPort() { requestCount += 1; return requestedPort },
    },
  })
  try {
    await callback({ requestedPort, requestCount: () => requestCount })
  } finally {
    if (original) Object.defineProperty(globalThis.navigator, "serial", original)
    else delete globalThis.navigator.serial
  }
}

test("Web Serial 首次连接会请求用户选择串口", async () => {
  await withSerialApi(async ({ requestedPort, requestCount }) => {
    const transport = new WebSerialTransport()
    await transport.connect({ baudRate: 115200 })
    assert.equal(requestCount(), 1)
    assert.equal(transport.port, requestedPort)
    await transport.disconnect()
  })
})
test("Web Serial 仅在明确启用时设置 DTR 和 RTS", async () => {
  await withSerialApi(async () => {
    const normalPort = createPort()
    const normalTransport = new WebSerialTransport()
    await normalTransport.connect({ port: normalPort })
    assert.deepEqual(normalPort.signals, [])
    await normalTransport.disconnect()

    const controlledPort = createPort()
    const controlledTransport = new WebSerialTransport()
    await controlledTransport.connect({ port: controlledPort, setControlSignals: true })
    assert.deepEqual(controlledPort.signals, [{
      dataTerminalReady: false,
      requestToSend: false,
    }])
    await controlledTransport.disconnect()
  })
})


test("选择 Web Serial 设备只取得授权端口而不建立连接", async () => {
  await withSerialApi(async ({ requestedPort, requestCount }) => {
    const selectedPort = await WebSerialTransport.selectPort()
    assert.equal(selectedPort, requestedPort)
    assert.equal(requestCount(), 1)
    assert.equal(requestedPort.openedWith, null)
  })
})

test("Web Serial 设备信息使用十六进制显示 USB VID 和 PID", () => {
  const port = createPort({ usbVendorId: 0x303a, usbProductId: 0x1001 })
  assert.deepEqual(WebSerialTransport.describePort(port), {
    name: "USB 串口设备",
    vendorId: "0x303A",
    productId: "0x1001",
  })
})

test("Web Serial 设备没有 USB 标识时返回明确的回退信息", () => {
  assert.deepEqual(WebSerialTransport.describePort(createPort()), {
    name: "串口设备",
    vendorId: "-",
    productId: "-",
  })
})

test("Web Serial 可以复用已有 SerialPort 而不再次选择", async () => {
  await withSerialApi(async ({ requestCount }) => {
    const selectedPort = createPort()
    const transport = new WebSerialTransport()
    await transport.connect({ baudRate: 460800, port: selectedPort })
    assert.equal(requestCount(), 0)
    assert.equal(transport.port, selectedPort)
    assert.equal(selectedPort.openedWith.baudRate, 460800)
    await transport.disconnect()
    assert.equal(selectedPort.closed, true)
  })
})
