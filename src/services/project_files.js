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
    result.push({ file, name: file.name, size: file.size, relativePath: path })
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
        files.push({ path, file: node.file, size: node.size })
      }
    }
  }

  collect(root)
  return { directories, files }
}

export async function runProjectUpload(mode, clear, upload) {
  if (mode === "clean" && !await clear()) return false
  await upload()
  return true
}
