const encoder = new TextEncoder()

export class WebSerialTransport {
  constructor() {
    this.name = "Web Serial"
    this.port = null
    this.reader = null
    this.writer = null
    this.readPromise = null
    this.onData = () => {}
    this.onDisconnect = () => {}
    this.closing = false
  }

  static isSupported() {
    return "serial" in navigator
  }

  static async selectPort() {
    if (!WebSerialTransport.isSupported()) {
      throw new Error("当前浏览器不支持 Web Serial，请使用桌面版 Chrome 或 Edge")
    }
    return navigator.serial.requestPort()
  }

  static describePort(port) {
    const info = port.getInfo()
    const formatId = (value) => value === undefined
      ? "-"
      : `0x${value.toString(16).padStart(4, "0").toUpperCase()}`
    return {
      name: info.usbVendorId === undefined && info.usbProductId === undefined ? "串口设备" : "USB 串口设备",
      vendorId: formatId(info.usbVendorId),
      productId: formatId(info.usbProductId),
    }
  }

  async connect({ baudRate = 115200, port = null, setControlSignals = false } = {}) {
    if (!WebSerialTransport.isSupported()) {
      throw new Error("当前浏览器不支持 Web Serial，请使用桌面版 Chrome 或 Edge")
    }
    this.closing = false
    this.port = port || await WebSerialTransport.selectPort()
    try {
      await this.port.open({ baudRate, dataBits: 8, stopBits: 1, parity: "none" })
      if (setControlSignals) {
        try {
          await this.port.setSignals({ dataTerminalReady: false, requestToSend: false })
        } catch (_error) {
          // 部分 USB CDC 实现不支持设置信号，不影响基本串口通信。
        }
      }
      this.writer = this.port.writable.getWriter()
      this.readPromise = this.readLoop()
    } catch (error) {
      await this.disconnect()
      throw error
    }
  }

  async readLoop() {
    try {
      while (this.port?.readable && !this.closing) {
        this.reader = this.port.readable.getReader()
        try {
          while (!this.closing) {
            const { value, done } = await this.reader.read()
            if (done) break
            if (value?.length) this.onData(value)
          }
        } finally {
          this.reader.releaseLock()
          this.reader = null
        }
      }
    } catch (error) {
      if (!this.closing) this.onDisconnect(error)
    }
  }

  async write(data) {
    if (!this.writer) throw new Error("串口尚未连接")
    await this.writer.write(typeof data === "string" ? encoder.encode(data) : data)
  }

  async disconnect() {
    this.closing = true
    const port = this.port
    if (this.reader) await this.reader.cancel().catch(() => {})
    await this.readPromise?.catch(() => {})
    this.readPromise = null
    if (this.writer) {
      this.writer.releaseLock()
      this.writer = null
    }
    this.port = null
    await port?.close().catch(() => {})
  }
}
