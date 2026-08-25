import assert from "node:assert/strict"
import test from "node:test"

import { BtreeService, hexToText, normalizeHex, textToHex } from "../src/services/btree_service.js"

test("BTree 文本和二进制数据使用十六进制无损转换", () => {
  assert.equal(textToHex("配置✓"), "e9858de7bdae e29c93".replaceAll(" ", ""))
  assert.equal(hexToText("e9858de7bdaee29c93"), "配置✓")
  assert.equal(normalizeHex("00 FF 10"), "00ff10")
  assert.throws(() => hexToText("ff"), /encoded data|编码|valid/i)
  assert.throws(() => normalizeHex("123"), /十六进制/)
})

test("BTree 分批读取解析记录并保留下一页游标", async () => {
  const commands = []
  const service = new BtreeService({
    async executeRaw(code, options) {
      commands.push({ code, options })
      return '__MPY_BTREE__{"records":[{"key":"61","value":"31"},{"key":"62","value":"ff"}],"has_more":true}\r\n'
    },
  })

  const page = await service.list("/data/config.db", "60", 50)

  assert.deepEqual(page, {
    records: [{ keyHex: "61", valueHex: "31" }, { keyHex: "62", valueHex: "ff" }],
    hasMore: true,
    nextCursor: "62",
  })
  assert.match(commands[0].code, /db\.items\(start\)/)
  assert.match(commands[0].code, /if start is not None and k==start/)
  assert.match(commands[0].code, /rows\[:50\]/)
  assert.equal(commands[0].options.label, "读取 BTree /data/config.db")
})

test("BTree 写操作区分新增、修改、删除并校验输入", async () => {
  const commands = []
  const service = new BtreeService({ async executeRaw(code) { commands.push(code); return "" } })

  await service.insert("/data.db", "61", "31")
  await service.update("/data.db", "61", "32")
  await service.remove("/data.db", "61")

  assert.match(commands[0], /if k in db:/)
  assert.match(commands[1], /if k not in db:/)
  assert.match(commands[2], /del db\[k\]/)
  assert.ok(commands.every((command) => command.includes("db.flush()") && command.includes("db.close()") && command.includes("f.close()")))
  await assert.rejects(service.insert("relative.db", "61", "31"), /绝对路径/)
  await assert.rejects(service.insert("/data.db", "", "31"), /键不能为空/)
})

test("BTree 设备错误转换为明确提示", async () => {
  const missingModule = new BtreeService({ async executeRaw() { throw new Error("ImportError: no module named 'btree'") } })
  const duplicate = new BtreeService({ async executeRaw() { throw new Error("ValueError: key_exists") } })

  await assert.rejects(missingModule.list("/data.db"), /不包含 btree 模块/)
  await assert.rejects(duplicate.insert("/data.db", "61", "31"), /键已存在/)
})
