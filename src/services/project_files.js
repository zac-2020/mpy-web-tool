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
          file,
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
