import test from "node:test"
import assert from "node:assert/strict"
import { buildLocalProject } from "../src/services/project_files.js"
import { readDirectoryFiles } from "../src/services/project_files.js"

function localFile(path, size) {
  return { name: path.split("/").at(-1), webkitRelativePath: path, size }
}

test("本地文件列表转换为保留目录层级的项目树", () => {
  const project = buildLocalProject([
    localFile("demo/main.py", 120),
    localFile("demo/lib/z.py", 30),
    localFile("demo/lib/a.py", 20),
  ])

  assert.equal(project.name, "demo")
  assert.equal(project.fileCount, 3)
  assert.equal(project.totalSize, 170)
  assert.equal(project.tree[0].type, "dir")
  assert.deepEqual(project.tree[0].children.map((node) => node.label), ["lib", "main.py"])
  assert.deepEqual(project.tree[0].children[0].children.map((node) => node.label), ["a.py", "z.py"])
})

test("本地项目树拒绝包含上级目录的异常相对路径", () => {
  const project = buildLocalProject([
    { name: "secret.py", webkitRelativePath: "demo/../secret.py", size: 10 },
    localFile("demo/main.py", 5),
  ])

  assert.equal(project.fileCount, 1)
  assert.equal(project.totalSize, 5)
})

test("原生目录句柄递归读取文件并保留相对路径", async () => {
  const mainFile = { name: "main.py", size: 12 }
  const libFile = { name: "sensor.py", size: 8 }
  const fileHandle = (file) => ({ kind: "file", name: file.name, async getFile() { return file } })
  const directoryHandle = (name, children) => ({
    kind: "directory",
    name,
    async *values() { yield* children },
  })
  const root = directoryHandle("demo", [
    fileHandle(mainFile),
    directoryHandle("lib", [fileHandle(libFile)]),
  ])

  const files = await readDirectoryFiles(root)
  assert.deepEqual(files.map((item) => item.relativePath), ["demo/main.py", "demo/lib/sensor.py"])
  assert.equal(files[1].file, libFile)
})
