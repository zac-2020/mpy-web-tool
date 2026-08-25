function pathParts(file) {
  const source = file.webkitRelativePath || file.relativePath || file.name || ""
  const parts = source.replaceAll("\\", "/").split("/").filter(Boolean)
  return parts.some((part) => part === "." || part === "..") ? [] : parts
}

function sortNodes(nodes) {
  nodes.sort((left, right) => {
    if (left.type !== right.type) return left.type === "dir" ? -1 : 1
    return left.label.localeCompare(right.label, "zh-CN")
  })
  for (const node of nodes) {
    if (node.children) sortNodes(node.children)
  }
  return nodes
}
async function collectFiles(directoryHandle, prefix, result) {
  for await (const handle of directoryHandle.values()) {
    const path = `${prefix}/${handle.name}`
    if (handle.kind === "directory") {
      await collectFiles(handle, path, result)
      continue
    }
    if (handle.kind !== "file") continue
    const file = await handle.getFile()
    result.push({ file, handle, name: file.name, size: file.size, relativePath: path })
  }
}

// 读取 File System Access API 返回的目录句柄，同时保留项目根目录和相对路径。
export async function readDirectoryFiles(directoryHandle) {
  const files = []
  await collectFiles(directoryHandle, directoryHandle.name, files)
  return files
}

// 将浏览器目录选择器返回的扁平 FileList 转换为可展示的项目目录树。
export function buildLocalProject(files) {
  const roots = []
  let fileCount = 0
  let totalSize = 0

  for (const file of Array.from(files)) {
    const parts = pathParts(file)
    if (!parts.length) continue

    let children = roots
    let currentPath = ""
    for (let index = 0; index < parts.length; index += 1) {
      const label = parts[index]
      currentPath = currentPath ? `${currentPath}/${label}` : label
      const isFile = index === parts.length - 1

      if (isFile) {
        children.push({
          id: currentPath,
          label,
          path: currentPath,
          type: "file",
          size: Number(file.size) || 0,
          file: file.file || file,
          handle: file.handle,
        })
        fileCount += 1
        totalSize += Number(file.size) || 0
        continue
      }

      let directory = children.find((node) => node.type === "dir" && node.label === label)
      if (!directory) {
        directory = { id: currentPath, label, path: currentPath, type: "dir", children: [] }
        children.push(directory)
      }
      children = directory.children
    }
  }

  sortNodes(roots)
  return {
    name: roots.length === 1 && roots[0].type === "dir" ? roots[0].label : "本地项目",
    fileCount,
    totalSize,
    tree: roots,
  }
}

export function buildProjectUpload(project) {
  const directories = []
  const files = []
  const root = project.tree.length === 1 && project.tree[0].type === "dir" ? project.tree[0].children : project.tree

  function collect(nodes, parent = "") {
    for (const node of nodes) {
      const path = `${parent}/${node.label}`
      if (node.type === "dir") {
        directories.push(path)
        collect(node.children, path)
      } else {
        files.push({ path, file: node.file, handle: node.handle, size: node.size })
      }
    }
  }

  collect(root)
  return { directories, files }
}

export async function prepareProjectUpload(upload) {
  const files = []
  for (const item of upload.files) {
    try {
      const file = item.handle ? await item.handle.getFile() : item.file
      const bytes = new Uint8Array(await file.arrayBuffer())
      files.push({ path: item.path, bytes, size: bytes.length })
    } catch (error) {
      throw new Error(`无法读取本地文件 ${item.path}，请重新打开本地文件夹：${error.message}`)
    }
  }
  return { directories: upload.directories, files }
}

export async function runProjectUpload(mode, prepare, clear, upload) {
  const project = await prepare()
  if (mode === "clean" && !await clear()) return false
  await upload(project)
  return true
}
const DEFAULT_SYNC_CONFIG = Object.freeze({ syncFolder: "", ignore: [] })
const SYNC_CONFIG_PATH = "/mpysync.conf"
export const SYNC_MANIFEST_PATH = "/mpysync.json"

function normalizedDevicePath(path) {
  const value = String(path || "").replaceAll("\\", "/")
  return value.startsWith("/") ? value : `/${value}`
}

function globSource(pattern) {
  let source = ""
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index]
    if (character === "*" && pattern[index + 1] === "*") {
      index += 1
      if (pattern[index + 1] === "/") {
        index += 1
        source += "(?:.*/)?"
      } else {
        source += ".*"
      }
    } else if (character === "*") {
      source += "[^/]*"
    } else if (character === "?") {
      source += "[^/]"
    } else {
      source += character.replace(/[|\\{}()[\]^$+?.]/g, "\\$&")
    }
  }
  return source
}

export function isSyncIgnored(path, patterns = []) {
  const relativePath = String(path || "").replaceAll("\\", "/").replace(/^\/+|\/+$/g, "")
  if (!relativePath) return false
  const segments = relativePath.split("/")
  return patterns.some((rawPattern) => {
    const pattern = String(rawPattern || "").replaceAll("\\", "/").replace(/^\/+|\/+$/g, "")
    if (!pattern) return false
    if (pattern.endsWith("/**")) {
      if (new RegExp(`^${globSource(pattern.slice(0, -3))}$`).test(relativePath)) return true
    }
    const matcher = new RegExp(`^${globSource(pattern)}$`)
    return pattern.includes("/") ? matcher.test(relativePath) : segments.some((segment) => matcher.test(segment))
  })
}

function parseSyncConfig(bytes) {
  if (!bytes) return { ...DEFAULT_SYNC_CONFIG, ignore: [] }
  let value
  try {
    value = JSON.parse(new TextDecoder().decode(bytes))
  } catch (_error) {
    throw new Error("mpysync.conf 不是有效的 JSON")
  }
  if (!value || Array.isArray(value) || typeof value !== "object") {
    throw new Error("mpysync.conf 必须是 JSON 对象")
  }
  const rawFolder = value.sync_folder ?? ""
  if (typeof rawFolder !== "string") throw new Error("mpysync.conf 的 sync_folder 必须是字符串")
  const normalizedFolder = rawFolder.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/g, "")
  const parts = normalizedFolder.split("/").filter(Boolean)
  if (
    normalizedFolder.startsWith("/")
    || /^[A-Za-z]:/.test(normalizedFolder)
    || parts.some((part) => part === "..")
  ) {
    throw new Error("mpysync.conf 的 sync_folder 必须是项目内的相对目录")
  }
  const ignore = value.ignore ?? []
  if (!Array.isArray(ignore) || ignore.some((item) => typeof item !== "string")) {
    throw new Error("mpysync.conf 的 ignore 必须是字符串数组")
  }
  return { syncFolder: parts.filter((part) => part !== ".").join("/"), ignore }
}

async function currentFileBytes(item) {
  try {
    const file = item.handle ? await item.handle.getFile() : item.file
    return new Uint8Array(await file.arrayBuffer())
  } catch (error) {
    throw new Error(`无法读取本地文件 ${item.path}，请重新打开本地文件夹：${error.message}`)
  }
}

async function sha256(bytes) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes)
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("")
}

function parentDirectories(paths) {
  const directories = new Set()
  for (const path of paths) {
    const parts = path.split("/").filter(Boolean)
    parts.pop()
    let current = ""
    for (const part of parts) {
      current += `/${part}`
      directories.add(current)
    }
  }
  return [...directories].sort((left, right) => left.split("/").length - right.split("/").length || left.localeCompare(right))
}

export async function prepareDiffSync(project) {
  const upload = buildProjectUpload(project)
  const configItem = upload.files.find((item) => item.path === SYNC_CONFIG_PATH)
  const config = parseSyncConfig(configItem ? await currentFileBytes(configItem) : null)
  const prefix = config.syncFolder ? `/${config.syncFolder}/` : "/"
  if (config.syncFolder && !upload.files.some((item) => item.path.startsWith(prefix))) {
    throw new Error(`mpysync.conf 的 sync_folder ${config.syncFolder} 不存在或不包含文件`)
  }
  const files = []

  for (const item of upload.files) {
    if (item.path === SYNC_CONFIG_PATH || !item.path.startsWith(prefix)) continue
    const relativePath = item.path.slice(prefix.length)
    if (!relativePath || isSyncIgnored(relativePath, config.ignore)) continue
    const bytes = await currentFileBytes(item)
    files.push({
      path: `/${relativePath}`,
      bytes,
      size: bytes.length,
      sha256: await sha256(bytes),
    })
  }

  files.sort((left, right) => left.path.localeCompare(right.path))
  return { config, files, directories: parentDirectories(files.map((file) => file.path)) }
}

function validManifest(manifest) {
  return !!manifest
    && manifest.version === 1
    && manifest.files
    && !Array.isArray(manifest.files)
    && typeof manifest.files === "object"
}

export function buildSyncPlan(prepared, snapshot) {
  const entries = (snapshot.entries || []).map((entry) => ({
    ...entry,
    path: normalizedDevicePath(entry.path),
  }))
  const deviceByPath = new Map(entries.map((entry) => [entry.path, entry]))
  const manifestValid = validManifest(snapshot.manifest)
  const previousFiles = manifestValid ? snapshot.manifest.files : {}
  const localPaths = new Set(prepared.files.map((file) => file.path))
  const localDirectories = new Set(prepared.directories)
  const added = []
  const modified = []
  const unchanged = []
  const protectedFiles = []
  const extraFiles = []
  const extraDirectories = []
  const conflictPaths = new Set()
  for (const directory of localDirectories) {
    if (deviceByPath.get(directory)?.type === "file") conflictPaths.add(directory)
  }
  for (const path of localPaths) {
    if (deviceByPath.get(path)?.type !== "dir") continue
    for (const entry of entries) {
      if (entry.path === path || entry.path.startsWith(`${path}/`)) conflictPaths.add(entry.path)
    }
  }
  const conflicts = entries
    .filter((entry) => conflictPaths.has(entry.path))
    .sort((left, right) => {
      if (left.type !== right.type) return left.type === "dir" ? 1 : -1
      return left.path.localeCompare(right.path)
    })


  for (const file of prepared.files) {
    const actual = deviceByPath.get(file.path)
    const previous = previousFiles[file.path.slice(1)]
    if (
      manifestValid
      && actual?.type === "file"
      && actual.size === file.size
      && previous?.size === file.size
      && previous?.sha256 === file.sha256
    ) {
      unchanged.push(file)
    } else if (!actual) {
      added.push(file)
    } else {
      modified.push(file)
    }
  }

  const ignoredAncestors = new Set()
  for (const entry of entries) {
    if (!isSyncIgnored(entry.path.slice(1), prepared.config.ignore)) continue
    let parent = entry.type === "dir" ? entry.path : entry.path.slice(0, entry.path.lastIndexOf("/"))
    while (parent) {
      ignoredAncestors.add(parent)
      const separator = parent.lastIndexOf("/")
      parent = separator > 0 ? parent.slice(0, separator) : ""
    }
  }

  for (const entry of entries) {
    if (entry.path === SYNC_MANIFEST_PATH || ignoredAncestors.has(entry.path) || conflictPaths.has(entry.path) || localPaths.has(entry.path) || localDirectories.has(entry.path)) continue
    const relativePath = entry.path.slice(1)
    if (isSyncIgnored(relativePath, prepared.config.ignore)) continue
    if (entry.path === "/boot.py") {
      protectedFiles.push(entry)
    } else if (entry.type === "dir") {
      extraDirectories.push(entry)
    } else {
      extraFiles.push(entry)
    }
  }

  const manifest = {
    version: 1,
    files: Object.fromEntries(prepared.files.map((file) => [
      file.path.slice(1),
      { size: file.size, sha256: file.sha256 },
    ])),
  }
  const uploads = [...added, ...modified]
  const hasBootChange = uploads.some((file) => file.path === "/boot.py")
  return {
    ...prepared,
    manifest,
    manifestValid,
    added,
    modified,
    unchanged,
    uploads,
    conflicts,
    extraFiles,
    extraDirectories,
    protectedFiles,
    hasBootChange,
  }
}
