const encoder = new TextEncoder()
const responseDecoder = new TextDecoder()
const decode = (bytes) => responseDecoder.decode(bytes)
const rawBanner = encoder.encode("raw REPL; CTRL-B to exit\r\n>")
const friendlyPrompt = encoder.encode(">>> ")

function endsWith(bytes, suffix) {
  if (bytes.length < suffix.length) return false
  const offset = bytes.length - suffix.length
  for (let index = 0; index < suffix.length; index += 1) {
    if (bytes[offset + index] !== suffix[index]) return false
  }
  return true
}

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))

function redactSecrets(command) {
  return command
    .replace(/("password"\s*:\s*)"[^"]*"/gi, '$1"••••••"')
    .replace(/(\.connect\([^,\n]+,\s*)("[^"]*"|'[^']*')/g, '$1"••••••"')
}

export class DeviceSession {
  constructor() {
    this.transport = null
    this.connected = false
    this.byteListeners = new Set()
    this.disconnectListeners = new Set()
    this.collectors = new Set()
    this.activityListeners = new Set()
    this.configRequests = new Map()
    this.lineBuffer = ""
    this.requestId = 0
    this.operation = Promise.resolve()
    this.rawActive = false
    this.lineDecoder = new TextDecoder()
  }

  onBytes(listener) {
    this.byteListeners.add(listener)
    return () => this.byteListeners.delete(listener)
  }

  onDisconnect(listener) {
    this.disconnectListeners.add(listener)
    return () => this.disconnectListeners.delete(listener)
  }

  onActivity(listener) {
    this.activityListeners.add(listener)
    return () => this.activityListeners.delete(listener)
  }

  emitActivity(activity) {
    for (const listener of this.activityListeners) listener({
      timestamp: new Date(),
      ...activity,
    })
  }

  async connect(transport, options) {
    if (this.connected || this.transport) await this.disconnect()
    this.transport = transport
    transport.onData = (bytes) => this.handleBytes(bytes)
    transport.onDisconnect = (error) => {
      if (this.transport !== transport) return
      this.connected = false
      this.transport = null
      const disconnectError = error || new Error("设备连接已断开")
      this.emitActivity({ type: "error", label: "连接", message: disconnectError.message })
      this.rejectPending(disconnectError)
      for (const listener of this.disconnectListeners) listener(disconnectError)
    }
    try {
      await transport.connect(options)
      this.connected = true
    } catch (error) {
      if (this.transport === transport) this.transport = null
      await transport.disconnect().catch(() => {})
      throw error
    }
  }

  async disconnect() {
    const transport = this.transport
    this.connected = false
    this.transport = null
    this.rawActive = false
    this.rejectPending(new Error("设备连接已断开"))
    await transport?.disconnect()
  }

  rejectPending(error) {
    for (const collector of [...this.collectors]) collector.reject(error)
    for (const [id, pending] of this.configRequests) {
      clearTimeout(pending.timeout)
      pending.reject(error)
      this.configRequests.delete(id)
    }
    this.lineBuffer = ""
    this.lineDecoder = new TextDecoder()
  }

  async write(data) {
    if (!this.connected) throw new Error("设备尚未连接")
    if (this.rawActive) throw new Error("设备正在执行 Raw REPL 操作")
    await this.writeDirect(data)
  }

  async writeDirect(data) {
    if (!this.connected || !this.transport) throw new Error("设备尚未连接")
    await this.transport.write(data)
  }

  handleBytes(bytes) {
    for (const listener of this.byteListeners) listener(bytes)
    for (const collector of [...this.collectors]) collector.push(bytes)

    this.lineBuffer += this.lineDecoder.decode(bytes, { stream: true })
    const lines = this.lineBuffer.split(/\r?\n/)
    this.lineBuffer = lines.pop()
    for (const line of lines) {
      const marker = line.indexOf("@cfg ")
      if (marker < 0) continue
      try {
        const response = JSON.parse(line.slice(marker + 5))
        const pending = this.configRequests.get(response.id)
        if (!pending) continue
        this.configRequests.delete(response.id)
        clearTimeout(pending.timeout)
        if (response.ok === 1) {
          this.emitActivity({ type: "success", label: "配置", message: `${pending.type} 完成` })
          pending.resolve(response.data)
        } else {
          const error = new Error(response.error || "设备配置请求失败")
          this.emitActivity({ type: "error", label: "配置", message: error.message })
          pending.reject(error)
        }
      } catch (_error) {
        // 普通日志可能包含 @cfg 字样，无法解析时交给终端原样展示。
      }
    }
  }

  collectUntil(predicate, timeoutMs = 5000, maxBytes = 16 * 1024 * 1024) {
    if (!this.connected) return Promise.reject(new Error("设备尚未连接"))
    return new Promise((resolve, reject) => {
      let buffer = new Uint8Array(1024)
      let length = 0
      let settled = false
      let timeout
      const finish = (callback, value) => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        this.collectors.delete(collector)
        callback(value)
      }
      const collector = {
        push: (bytes) => {
          if (length + bytes.length > maxBytes) {
            finish(reject, new Error("设备响应超过大小限制"))
            return
          }
          if (length + bytes.length > buffer.length) {
            let capacity = buffer.length
            while (capacity < length + bytes.length) capacity *= 2
            const grown = new Uint8Array(capacity)
            grown.set(buffer.subarray(0, length))
            buffer = grown
          }
          buffer.set(bytes, length)
          length += bytes.length
          const value = buffer.subarray(0, length)
          try {
            if (predicate(value)) finish(resolve, value.slice())
          } catch (error) {
            finish(reject, error)
          }
        },
        reject: (error) => finish(reject, error),
      }
      timeout = setTimeout(() => finish(reject, new Error("等待设备响应超时")), timeoutMs)
      this.collectors.add(collector)
    })
  }

  requestConfig(type, payload = {}, timeoutMs = 5000) {
    if (!this.connected) return Promise.reject(new Error("设备尚未连接"))
    const id = ++this.requestId
    const command = `@cfg ${JSON.stringify({ ...payload, type, id })}`
    this.emitActivity({ type: "command", label: "配置", content: redactSecrets(command) })
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.configRequests.delete(id)
        const error = new Error("键盘配置请求超时")
        this.emitActivity({ type: "error", label: "配置", message: error.message })
        reject(error)
      }, timeoutMs)
      this.configRequests.set(id, { resolve, reject, timeout, type })
      this.write(`${command}\r\n`).catch((error) => {
        clearTimeout(timeout)
        this.configRequests.delete(id)
        this.emitActivity({ type: "error", label: "配置", message: error.message })
        reject(error)
      })
    })
  }

  runExclusive(task) {
    const next = this.operation.then(task, task)
    this.operation = next.catch(() => {})
    return next
  }

  async executeRawCode(code) {
    const resultPromise = this.collectUntil((bytes) => {
      const size = bytes.length
      return size >= 2 && bytes[size - 2] === 4 && bytes[size - 1] === 62
    }, 15000)
    const command = encoder.encode(code)
    for (let offset = 0; offset < command.length; offset += 256) {
      await this.writeDirect(command.slice(offset, offset + 256))
      await delay(10)
    }
    await this.writeDirect(new Uint8Array([4]))
    const response = await resultPromise

    let text = decode(response)
    const okIndex = text.indexOf("OK")
    if (okIndex >= 0) text = text.slice(okIndex + 2)
    const parts = text.split("\x04")
    const stdout = parts[0] || ""
    const stderr = parts[1] || ""
    if (stderr.trim()) throw new Error(stderr.trim())
    return stdout
  }

  executeRaw(code, { label = "Raw REPL", displayCode = code } = {}) {
    return this.runExclusive(async () => {
      this.rawActive = true
      let enteredRaw = false
      this.emitActivity({ type: "command", label, content: redactSecrets(displayCode) })
      try {
        await this.writeDirect(new Uint8Array([13, 3]))
        await delay(80)
        const bannerPromise = this.collectUntil(
          (bytes) => endsWith(bytes, rawBanner),
          6000,
        )
        await this.writeDirect(new Uint8Array([13, 1]))
        await bannerPromise
        enteredRaw = true

        const rebootPromise = this.collectUntil(
          (bytes) => endsWith(bytes, rawBanner),
          6000,
        )
        await this.writeDirect(new Uint8Array([4]))
        await rebootPromise

        const stdout = await this.executeRawCode(code)
        await this.writeDirect(new Uint8Array([2]))
        enteredRaw = false
        this.emitActivity({ type: "success", label, message: "执行完成" })
        return stdout
      } catch (error) {
        this.emitActivity({ type: "error", label, message: error.message })
        throw error
      } finally {
        if (enteredRaw && this.connected) {
          await this.writeDirect(new Uint8Array([2])).catch(() => {})
        }
        this.rawActive = false
      }
    })
  }

  async executeFile(path, entryName = null) {
    const match = typeof path === "string" && path.match(/^\/(.+)\.(py|mpy)$/i)
    const parts = match?.[1].split("/")
    if (!parts?.every((part) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(part))) {
      throw new Error("请选择有效的设备模块文件")
    }
    if (entryName !== null && (typeof entryName !== "string" || entryName.length > 64 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(entryName))) {
      throw new Error("请输入有效的入口函数名")
    }
    const moduleName = parts.join(".")
    const cachedModules = parts.map((_, index) => parts.slice(0, index + 1).join(".")).reverse()
    const importCommand = parts.length === 1 ? `import ${moduleName}` : `from ${parts.slice(0, -1).join(".")} import ${parts.at(-1)}`
    const command = ["import sys", ...cachedModules.map((name) => `sys.modules.pop('${name}',None)`), importCommand, entryName && `${parts.at(-1)}.${entryName}()`].filter(Boolean).join(";")

    return this.runExclusive(async () => {
      this.rawActive = true
      this.emitActivity({ type: "command", label: "运行设备文件", content: `# 启动 ${path}（实际命令由普通 REPL 回显）` })
      try {
        const promptPromise = this.collectUntil((bytes) => endsWith(bytes, friendlyPrompt), 3000, 64 * 1024)
        await this.writeDirect(new Uint8Array([13, 3, 3]))
        await promptPromise
        await this.writeDirect(`${command}\r`)
        this.emitActivity({ type: "success", label: "运行设备文件", message: `已启动 ${path}，可使用 Ctrl-C 中断` })
      } catch (error) {
        this.emitActivity({ type: "error", label: "运行设备文件", message: error.message })
        throw error
      } finally {
        this.rawActive = false
      }
    })
  }
  async interrupt() {
    await this.write(new Uint8Array([3]))
  }

  async softReset() {
    await this.write(new Uint8Array([13, 3]))
    await delay(80)
    await this.write(new Uint8Array([4]))
  }

  detectProjectFromStartup(projectName, timeoutMs = 8000) {
    if (typeof projectName !== "string" || !projectName.trim()) {
      return Promise.reject(new Error("项目标识不能为空"))
    }
    return this.runExclusive(async () => {
      const marker = projectName.trim()
      this.emitActivity({ type: "command", label: "项目检测", content: `# 软复位并等待启动日志：${marker}` })
      try {
        await this.writeDirect(new Uint8Array([13, 3]))
        await delay(80)
        const startupResult = this.collectUntil(
          (bytes) => decode(bytes).includes(marker),
          timeoutMs,
          256 * 1024,
        ).then((output) => ({ output }), (error) => ({ error }))
        await this.writeDirect(new Uint8Array([4]))
        const result = await startupResult
        if (result.error) throw result.error
        const output = decode(result.output)
        this.emitActivity({ type: "success", label: "项目检测", message: `已识别 ${marker}` })
        return output
      } catch (error) {
        const detectedError = error.message === "等待设备响应超时"
          ? new Error(`启动日志中未识别到项目标识 ${marker}`)
          : error
        this.emitActivity({ type: "error", label: "项目检测", message: detectedError.message })
        throw detectedError
      }
    })
  }

  executeRawBatch(task) {
    return this.runExclusive(async () => {
      this.rawActive = true
      let enteredRaw = false
      try {
        await this.writeDirect(new Uint8Array([13, 3]))
        await delay(80)
        const bannerPromise = this.collectUntil(
          (bytes) => endsWith(bytes, rawBanner),
          6000,
        )
        await this.writeDirect(new Uint8Array([13, 1]))
        await bannerPromise
        enteredRaw = true

        return await task(async (code, { label = "Raw REPL", displayCode = code } = {}) => {
          this.emitActivity({ type: "command", label, content: redactSecrets(displayCode) })
          try {
            const output = await this.executeRawCode(code)
            this.emitActivity({ type: "success", label, message: "执行完成" })
            return output
          } catch (error) {
            this.emitActivity({ type: "error", label, message: error.message })
            throw error
          }
        })
      } finally {
        if (enteredRaw && this.connected) {
          await this.writeDirect(new Uint8Array([2])).catch(() => {})
          await delay(20)
          await this.writeDirect(new Uint8Array([4])).catch(() => {})
        }
        this.rawActive = false
      }
    })
  }
}
