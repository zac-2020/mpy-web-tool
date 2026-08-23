const quote = (value) => JSON.stringify(value)
const WRITE_CHUNK_SIZE = 4096

function extractMarker(text, marker) {
  const index = text.lastIndexOf(marker)
  if (index < 0) throw new Error("设备没有返回预期的文件结果")
  return text.slice(index + marker.length).trim()
}

export class FileService {
  constructor(session) {
    this.session = session
  }

  async list(path = "/") {
    const code = [
      "import os,ujson",
      `p=${quote(path)}`,
      "r=[]",
      "for e in os.ilistdir(p):",
      " r.append({'name':e[0],'type':'dir' if e[1]&0x4000 else 'file','size':e[3] if len(e)>3 else 0})",
      "print('__MPY_JSON__'+ujson.dumps(r))",
    ].join("\n")
    const output = await this.session.executeRaw(code, { label: `列出文件 ${path}` })
    return JSON.parse(extractMarker(output, "__MPY_JSON__"))
  }

  async listPythonFiles(path = "/") {
    const code = [
      "import os,ujson",
      `stack=[${quote(path)}]`,
      "r=[]",
      "while stack:",
      " p=stack.pop()",
      " for e in os.ilistdir(p):",
      "  q=(p.rstrip('/')+'/'+e[0])",
      "  if e[1]&0x4000:",
      "   stack.append(q)",
      "  elif e[0].lower().endswith('.py'):",
      "   r.append(q)",
      "print('__MPY_FILES__'+ujson.dumps(r))",
    ].join("\n")
    const output = await this.session.executeRaw(code, { label: "扫描设备 Python 文件" })
    return JSON.parse(extractMarker(output, "__MPY_FILES__")).sort()
  }

  async read(path) {
    return new TextDecoder().decode(await this.readBytes(path))
  }

  async readBytes(path) {
    const code = [
      "import ubinascii",
      `f=open(${quote(path)},'rb')`,
      "print('__MPY_HEX__'+ubinascii.hexlify(f.read()).decode())",
      "f.close()",
    ].join("\n")
    const output = await this.session.executeRaw(code, { label: `读取文件 ${path}` })
    const hex = extractMarker(output, "__MPY_HEX__")
    if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(hex)) {
      throw new Error("设备返回了无效的文件数据")
    }
    const bytes = new Uint8Array(hex.length / 2)
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
    }
    return bytes
  }

  async write(path, content) {
    await this.writeBytes(path, new TextEncoder().encode(content))
  }

  async writeBytes(path, bytes, onProgress, signal) {
    signal?.throwIfAborted()
    const temporaryPath = `${path}.mpy-upload`
    const removeTemporary = [
      "import os",
      "try:",
      ` os.remove(${quote(temporaryPath)})`,
      "except OSError:",
      " pass",
    ].join("\n")

    await this.session.executeRaw(
      `${removeTemporary}\nopen(${quote(temporaryPath)},'wb').close()`,
      { label: "文件上传", displayCode: `# 准备写入 ${path}（${bytes.length} bytes）` },
    )
    try {
      for (let offset = 0; offset < bytes.length; offset += WRITE_CHUNK_SIZE) {
        signal?.throwIfAborted()
        const chunk = bytes.slice(offset, offset + WRITE_CHUNK_SIZE)
        const hex = Array.from(chunk, (value) => value.toString(16).padStart(2, "0")).join("")
        await this.session.executeRaw([
          "import ubinascii",
          `f=open(${quote(temporaryPath)},'ab')`,
          `f.write(ubinascii.unhexlify(${quote(hex)}))`,
          "f.close()",
        ].join("\n"), {
          label: "文件上传",
          displayCode: `# 写入 ${path}：${offset + chunk.length} / ${bytes.length} bytes`,
        })
        signal?.throwIfAborted()
        onProgress?.(offset + chunk.length, bytes.length)
      }

      signal?.throwIfAborted()
      await this.session.executeRaw([
        "import os",
        "try:",
        ` os.remove(${quote(path)})`,
        "except OSError:",
        " pass",
        `os.rename(${quote(temporaryPath)},${quote(path)})`,
      ].join("\n"), {
        label: "文件上传",
        displayCode: `# 完成写入并替换 ${path}`,
      })
    } catch (error) {
      await this.session.executeRaw(removeTemporary, {
        label: "文件上传",
        displayCode: `# 清理未完成的临时文件 ${temporaryPath}`,
      }).catch(() => {})
      throw error
    }
  }

  async mkdir(path) {
    await this.session.executeRaw(`import os\nos.mkdir(${quote(path)})`, { label: `创建目录 ${path}` })
  }

  async ensureDirectories(paths) {
    if (!paths.length) return
    await this.session.executeRaw([
      "import os",
      `for p in ${quote(paths)}:`,
      " try:",
      "  os.mkdir(p)",
      " except OSError:",
      "  pass",
    ].join("\n"), { label: "创建项目目录" })
  }

  async remove(path, isDirectory = false) {
    await this.session.executeRaw(
      `import os\nos.${isDirectory ? "rmdir" : "remove"}(${quote(path)})`,
      { label: `删除${isDirectory ? "目录" : "文件"} ${path}` },
    )
  }

  async clearDeviceFiles() {
    const code = [
      "import os,ujson",
      "stack=['/']",
      "dirs=[]",
      "removed=[]",
      "failed=[]",
      "while stack:",
      " p=stack.pop()",
      " for e in os.ilistdir(p):",
      "  q=p.rstrip('/')+'/'+e[0]",
      "  if q=='/boot.py':",
      "   continue",
      "  if e[1]&0x4000:",
      "   stack.append(q)",
      "   dirs.append(q)",
      "  else:",
      "   try:",
      "    os.remove(q)",
      "    removed.append(q)",
      "   except OSError as ex:",
      "    failed.append([q,str(ex)])",
      "for q in reversed(dirs):",
      " try:",
      "  os.rmdir(q)",
      "  removed.append(q+'/')",
      " except OSError as ex:",
      "  failed.append([q,str(ex)])",
      "print('__MPY_CLEAR__'+ujson.dumps({'removed':removed,'failed':failed}))",
    ].join("\n")
    const output = await this.session.executeRaw(code, {
      label: "清空设备文件",
      displayCode: "# 递归清空设备文件，保留 /boot.py",
    })
    const result = JSON.parse(extractMarker(output, "__MPY_CLEAR__"))
    if (result.failed.length) {
      const error = new Error(`已删除 ${result.removed.length} 项，另有 ${result.failed.length} 项删除失败：${result.failed[0][0]}`)
      error.result = result
      throw error
    }
    return result
  }
}
