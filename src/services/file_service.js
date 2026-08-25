import { formatBytes } from "../format.js"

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

  async listRunnableFiles(path = "/") {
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
      "  elif e[0].lower().endswith('.py') or e[0].lower().endswith('.mpy'):",
      "   r.append(q)",
      "print('__MPY_FILES__'+ujson.dumps(r))",
    ].join("\n")
    const output = await this.session.executeRaw(code, { label: "扫描设备可运行文件" })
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
      { label: "文件上传", displayCode: `# 准备写入 ${path}（${formatBytes(bytes.length)}）` },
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
          displayCode: `# 写入 ${path}：${formatBytes(offset + chunk.length)} / ${formatBytes(bytes.length)}`,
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

  async scanSyncState() {
    const code = [
      "import os,ujson",
      "stack=['/']",
      "while stack:",
      " p=stack.pop()",
      " for e in os.ilistdir(p):",
      "  q=p.rstrip('/')+'/'+e[0]",
      "  d=bool(e[1]&0x4000)",
      "  print('__MPY_SYNC_ENTRY__'+ujson.dumps({'path':q,'type':'dir' if d else 'file','size':0 if d else (e[3] if len(e)>3 else 0)}))",
      "  if d:",
      "   stack.append(q)",
      "try:",
      " f=open('/mpysync.json','r')",
      " s=f.read()",
      " f.close()",
      " print('__MPY_SYNC_MANIFEST__'+s)",
      "except OSError:",
      " print('__MPY_SYNC_MANIFEST__')",
    ].join("\n")
    const output = await this.session.executeRaw(code, {
      label: "读取差异同步状态",
      displayCode: "# 递归读取设备文件路径、大小和 /mpysync.json",
    })
    const entries = []
    let manifestText
    for (const line of output.split(/\r?\n/)) {
      const entryIndex = line.indexOf("__MPY_SYNC_ENTRY__")
      if (entryIndex >= 0) {
        entries.push(JSON.parse(line.slice(entryIndex + "__MPY_SYNC_ENTRY__".length)))
      }
      const manifestIndex = line.indexOf("__MPY_SYNC_MANIFEST__")
      if (manifestIndex >= 0) {
        manifestText = line.slice(manifestIndex + "__MPY_SYNC_MANIFEST__".length).trim()
      }
    }
    if (manifestText === undefined) throw new Error("设备没有返回差异同步状态")
    if (!manifestText) return { entries, manifest: null, manifestStatus: "missing" }
    try {
      const manifest = JSON.parse(manifestText)
      const valid = manifest?.version === 1
        && manifest.files
        && !Array.isArray(manifest.files)
        && typeof manifest.files === "object"
      return { entries, manifest: valid ? manifest : null, manifestStatus: valid ? "valid" : "invalid" }
    } catch (_error) {
      return { entries, manifest: null, manifestStatus: "invalid" }
    }
  }

  async writeSyncManifest(manifest, signal) {
    signal?.throwIfAborted()
    await this.writeBytes("/mpysync.json", new TextEncoder().encode(JSON.stringify(manifest)), undefined, signal)
  }

  async deleteSyncManifest() {
    await this.session.executeRaw([
      "import os",
      "try:",
      " os.remove('/mpysync.json')",
      "except OSError:",
      " pass",
    ].join("\n"), {
      label: "更新同步状态",
      displayCode: "# 删除旧的 /mpysync.json",
    })
  }

  async removeSyncEntries(entries, signal) {
    signal?.throwIfAborted()
    const files = entries
      .filter((entry) => entry.type !== "dir")
      .map((entry) => entry.path)
      .sort()
    const dirs = entries
      .filter((entry) => entry.type === "dir")
      .map((entry) => entry.path)
      .sort((left, right) => left.split("/").length - right.split("/").length || left.localeCompare(right))
    if (!files.length && !dirs.length) return { removed: [], failed: [] }
    const code = [
      "import os,ujson",
      `files=${quote(files)}`,
      `dirs=${quote(dirs)}`,
      "removed=[]",
      "failed=[]",
      "for p in files:",
      " try:",
      "  os.remove(p)",
      "  removed.append(p)",
      " except OSError as ex:",
      "  failed.append([p,str(ex)])",
      "for p in reversed(dirs):",
      " try:",
      "  os.rmdir(p)",
      "  removed.append(p)",
      " except OSError as ex:",
      "  failed.append([p,str(ex)])",
      "print('__MPY_SYNC_REMOVE__'+ujson.dumps({'removed':removed,'failed':failed}))",
    ].join("\n")
    const output = await this.session.executeRaw(code, {
      label: "删除差异文件",
      displayCode: `# 删除 ${files.length} 个文件和 ${dirs.length} 个目录`,
    })
    signal?.throwIfAborted()
    const result = JSON.parse(extractMarker(output, "__MPY_SYNC_REMOVE__"))
    if (result.failed.length) {
      throw new Error(`有 ${result.failed.length} 项删除失败：${result.failed[0][0]}`)
    }
    return result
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
