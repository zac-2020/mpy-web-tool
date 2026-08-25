const marker = "__MPY_BTREE__"
const quote = (value) => JSON.stringify(value)

function databaseScript(path, body) {
  return [
    "import btree,ubinascii,ujson",
    `f=open(${quote(path)},'r+b')`,
    "try:",
    " db=btree.open(f)",
    " try:",
    ...body.map((line) => `  ${line}`),
    " finally:",
    "  db.close()",
    "finally:",
    " f.close()",
  ].join("\n")
}

function validatePath(path) {
  if (typeof path !== "string" || !path.startsWith("/") || path === "/" || path.includes("\0")) {
    throw new Error("请输入有效的设备数据库绝对路径")
  }
  return path
}

function parseResult(output) {
  const index = output.lastIndexOf(marker)
  if (index < 0) throw new Error("设备没有返回有效的 BTree 结果")
  return JSON.parse(output.slice(index + marker.length).trim())
}

function mapDeviceError(error) {
  if (error.message.includes("key_exists")) return new Error("键已存在")
  if (error.message.includes("key_not_found")) return new Error("键不存在")
  if (error.message.includes("no module named 'btree'") || error.message.includes("No module named btree")) {
    return new Error("当前 MicroPython 固件不包含 btree 模块")
  }
  return error
}

export function normalizeHex(value, allowEmpty = true) {
  const hex = String(value).replace(/\s/g, "").toLowerCase()
  if ((!allowEmpty && !hex) || hex.length % 2 || !/^[0-9a-f]*$/.test(hex)) {
    throw new Error(allowEmpty ? "请输入有效的偶数位十六进制数据" : "键不能为空，且必须是偶数位十六进制数据")
  }
  return hex
}

export function textToHex(value) {
  return Array.from(new TextEncoder().encode(value), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

export function hexToText(value) {
  const hex = normalizeHex(value)
  const bytes = Uint8Array.from({ length: hex.length / 2 }, (_, index) => Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16))
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
}

export class BtreeService {
  constructor(session) {
    this.session = session
  }

  async list(path, cursor = "", limit = 50) {
    validatePath(path)
    const cursorHex = normalizeHex(cursor)
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("每批记录数必须在 1 到 100 之间")
    const code = databaseScript(path, [
      `start=ubinascii.unhexlify(${quote(cursorHex)}) if ${quote(cursorHex)} else None`,
      "rows=[]",
      "items=db.items(start) if start is not None else db.items()",
      "for k,v in items:",
      " if start is not None and k==start:",
      "  continue",
      " rows.append({'key':ubinascii.hexlify(k).decode(),'value':ubinascii.hexlify(v).decode()})",
      ` if len(rows)>${limit}:`,
      "  break",
      `print(${quote(marker)}+ujson.dumps({'records':rows[:${limit}],'has_more':len(rows)>${limit}}))`,
    ])
    try {
      const result = parseResult(await this.session.executeRaw(code, { label: `读取 BTree ${path}` }))
      const records = result.records.map((record) => ({ keyHex: record.key, valueHex: record.value }))
      return { records, hasMore: result.has_more === true, nextCursor: records.at(-1)?.keyHex || "" }
    } catch (error) {
      throw mapDeviceError(error)
    }
  }

  insert(path, keyHex, valueHex) {
    return this.write(path, keyHex, valueHex, true)
  }

  update(path, keyHex, valueHex) {
    return this.write(path, keyHex, valueHex, false)
  }

  async write(path, keyHex, valueHex, insertOnly) {
    validatePath(path)
    const key = normalizeHex(keyHex, false)
    const value = normalizeHex(valueHex)
    const code = databaseScript(path, [
      `k=ubinascii.unhexlify(${quote(key)})`,
      `v=ubinascii.unhexlify(${quote(value)})`,
      `if ${insertOnly ? "k in db" : "k not in db"}:`,
      ` raise ${insertOnly ? "ValueError('key_exists')" : "KeyError('key_not_found')"}`,
      "db[k]=v",
      "db.flush()",
    ])
    try {
      await this.session.executeRaw(code, { label: `${insertOnly ? "新增" : "修改"} BTree 记录` })
    } catch (error) {
      throw mapDeviceError(error)
    }
  }

  async remove(path, keyHex) {
    validatePath(path)
    const key = normalizeHex(keyHex, false)
    const code = databaseScript(path, [
      `k=ubinascii.unhexlify(${quote(key)})`,
      "if k not in db:",
      " raise KeyError('key_not_found')",
      "del db[k]",
      "db.flush()",
    ])
    try {
      await this.session.executeRaw(code, { label: "删除 BTree 记录" })
    } catch (error) {
      throw mapDeviceError(error)
    }
  }
}
