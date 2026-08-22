const encoder = new TextEncoder()
export class WebReplTransport {
  constructor() {
    this.name = "WebREPL"
    this.socket = null
    this.onData = () => {}
    this.onDisconnect = () => {}
  }

  async connect({ url, password }) {
    const address = url.trim().replace(/\/$/, "")
    if (!address) throw new Error("请输入 WebREPL 地址")
    const endpoint = address.includes("://")
      ? `${address}/`
      : `ws://${address.includes(":") ? address : `${address}:8266`}/`
    if (!/^wss?:\/\//i.test(endpoint)) throw new Error("WebREPL 地址仅支持 ws:// 或 wss://")
    if (globalThis.location?.protocol === "https:" && endpoint.startsWith("ws://")) {
      throw new Error("HTTPS 页面不能连接未加密的 ws:// WebREPL，请使用本地页面或 wss://")
    }

    await new Promise((resolve, reject) => {
      let handshake = ""
      let passwordSent = false
      let settled = false
      let timeout
      const handshakeDecoder = new TextDecoder()
      const socket = new WebSocket(endpoint)
      this.socket = socket
      socket.binaryType = "arraybuffer"

      const fail = (error) => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        socket.onclose = null
        socket.onerror = null
        socket.onmessage = null
        if (this.socket === socket) this.socket = null
        socket.close()
        reject(error)
      }

      timeout = setTimeout(() => fail(new Error("WebREPL 连接超时")), 10000)
      socket.onerror = () => fail(new Error("WebREPL WebSocket 连接失败"))
      socket.onclose = () => {
        if (!settled) {
          fail(new Error("WebREPL 在登录完成前断开"))
          return
        }
        if (this.socket === socket) this.socket = null
        this.onDisconnect(new Error("WebREPL 已断开"))
      }
      socket.onmessage = async (event) => {
        try {
          const bytes = event.data instanceof ArrayBuffer
            ? new Uint8Array(event.data)
            : encoder.encode(typeof event.data === "string" ? event.data : await event.data.text())
          this.onData(bytes)
          handshake += handshakeDecoder.decode(bytes, { stream: true })
          if (!passwordSent && handshake.includes("Password: ")) {
            passwordSent = true
            socket.send(`${password}\r`)
          }
          if (handshake.includes("WebREPL connected") || handshake.includes(">>> ")) {
            if (settled) return
            settled = true
            clearTimeout(timeout)
            resolve()
          } else if (handshake.toLowerCase().includes("access denied")) {
            fail(new Error("WebREPL 密码错误"))
          }
        } catch (error) {
          fail(error)
        }
      }
    })
  }

  async write(data) {
    if (this.socket?.readyState !== WebSocket.OPEN) throw new Error("WebREPL 尚未连接")
    const text = typeof data === "string" ? data : new TextDecoder().decode(data)
    this.socket.send(text.replace(/\n/g, "\r"))
  }

  async disconnect() {
    if (this.socket) {
      this.socket.onclose = null
      this.socket.close()
      this.socket = null
    }
  }
}
