import test from "node:test"
import assert from "node:assert/strict"
import * as projectFiles from "../src/services/project_files.js"

const { buildLocalProject, readDirectoryFiles } = projectFiles

function localFile(path, size) {
  return { name: path.split("/").at(-1), webkitRelativePath: path, size }
}

function localFileContent(path, content) {
  const bytes = new TextEncoder().encode(content)
  return {
    ...localFile(path, bytes.length),
    async arrayBuffer() { return bytes.buffer.slice(0) },
  }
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
  assert.equal(files[1].handle.name, "sensor.py")
})

test("项目上传保留内部目录且不包含最外层项目目录", () => {
  const main = localFile("demo/main.py", 120)
  const library = localFile("demo/lib/a.py", 20)
  const upload = projectFiles.buildProjectUpload(buildLocalProject([main, library]))

  assert.deepEqual(upload.directories, ["/lib"])
  assert.deepEqual(upload.files.map((item) => item.path), ["/lib/a.py", "/main.py"])
  assert.equal(upload.files[1].file, main)
})

test("纯净上传先读取本地项目，仅在读取和清空成功后上传", async () => {
  const completed = []
  const cleanResult = await projectFiles.runProjectUpload(
    "clean",
    async () => { completed.push("prepare"); return "prepared" },
    async () => { completed.push("clear"); return true },
    async (project) => { assert.equal(project, "prepared"); completed.push("upload") },
  )
  const failedResult = await projectFiles.runProjectUpload(
    "clean",
    async () => "prepared",
    async () => false,
    async () => { throw new Error("清空失败后不应上传") },
  )
  await projectFiles.runProjectUpload(
    "incremental",
    async () => "prepared",
    async () => { throw new Error("增量上传不应清空设备") },
    async () => { completed.push("incremental") },
  )
  await assert.rejects(
    projectFiles.runProjectUpload(
      "clean",
      async () => { throw new Error("本地文件不可读") },
      async () => { throw new Error("本地文件读取失败后不应清空设备") },
      async () => { throw new Error("本地文件读取失败后不应上传") },
    ),
    /本地文件不可读/,
  )

  assert.equal(cleanResult, true)
  assert.equal(failedResult, false)
  assert.deepEqual(completed, ["prepare", "clear", "upload", "incremental"])
})

test("项目上传前通过文件句柄重新读取最新内容", async () => {
  const prepared = await projectFiles.prepareProjectUpload({
    directories: ["/lib"],
    files: [{
      path: "/main.py",
      file: { async arrayBuffer() { throw new Error("旧文件快照不可读") } },
      handle: { async getFile() { return { async arrayBuffer() { return Uint8Array.of(1, 2, 3).buffer } } } },
    }],
  })

  assert.deepEqual(prepared.directories, ["/lib"])
  assert.deepEqual([...prepared.files[0].bytes], [1, 2, 3])
})
test("差异同步缺少配置时同步项目根目录并排除配置文件", async () => {
  const project = buildLocalProject([
    localFileContent("demo/main.py", "print('ok')"),
    localFileContent("demo/lib/a.py", "value = 1"),
  ])

  const prepared = await projectFiles.prepareDiffSync(project)

  assert.deepEqual(prepared.files.map((file) => file.path), ["/lib/a.py", "/main.py"])
  assert.equal(prepared.files[0].sha256.length, 64)
  assert.deepEqual(prepared.directories, ["/lib"])
})

test("差异同步配置支持同步子目录和简单 Glob 忽略规则", async () => {
  const project = buildLocalProject([
    localFileContent("demo/mpysync.conf", JSON.stringify({
      sync_folder: "src",
      ignore: ["*.log", "**/__pycache__/**", "private/**"],
    })),
    localFileContent("demo/src/main.py", "print('ok')"),
    localFileContent("demo/src/debug.log", "ignored"),
    localFileContent("demo/src/lib/__pycache__/a.pyc", "ignored"),
    localFileContent("demo/src/private/key.json", "ignored"),
    localFileContent("demo/outside.py", "ignored"),
  ])

  const prepared = await projectFiles.prepareDiffSync(project)

  assert.deepEqual(prepared.files.map((file) => file.path), ["/main.py"])
  assert.equal(prepared.config.syncFolder, "src")
  assert.equal(projectFiles.isSyncIgnored("lib/debug.log", ["*.log"]), true)
  assert.equal(projectFiles.isSyncIgnored("lib/cache/data.bin", ["lib/cache/?ata.bin"]), true)
  assert.equal(projectFiles.isSyncIgnored("private", ["private/**"]), true)
})

test("差异同步拒绝无效配置和越界同步目录", async () => {
  const invalidJson = buildLocalProject([localFileContent("demo/mpysync.conf", "{")])
  const unsafeFolder = buildLocalProject([
    localFileContent("demo/mpysync.conf", JSON.stringify({ sync_folder: "../secret", ignore: [] })),
  ])

  await assert.rejects(projectFiles.prepareDiffSync(invalidJson), /mpysync\.conf.*JSON/)
  await assert.rejects(projectFiles.prepareDiffSync(unsafeFolder), /sync_folder/)
})

test("有效状态清单按哈希和设备实际大小生成差异计划", () => {
  const prepared = {
    config: { ignore: ["cache/**"] },
    directories: ["/lib"],
    files: [
      { path: "/main.py", size: 3, sha256: "same" },
      { path: "/lib/new.py", size: 4, sha256: "new" },
      { path: "/boot.py", size: 5, sha256: "boot-new" },
    ],
  }
  const plan = projectFiles.buildSyncPlan(prepared, {
    entries: [
      { path: "/main.py", type: "file", size: 3 },
      { path: "/boot.py", type: "file", size: 5 },
      { path: "/old.py", type: "file", size: 1 },
      { path: "/cache/data.bin", type: "file", size: 9 },
      { path: "/empty", type: "dir", size: 0 },
    ],
    manifest: {
      version: 1,
      files: {
        "main.py": { size: 3, sha256: "same" },
        "boot.py": { size: 5, sha256: "boot-old" },
      },
    },
  })

  assert.deepEqual(plan.unchanged.map((file) => file.path), ["/main.py"])
  assert.deepEqual(plan.added.map((file) => file.path), ["/lib/new.py"])
  assert.deepEqual(plan.modified.map((file) => file.path), ["/boot.py"])
  assert.equal(plan.hasBootChange, true)
  assert.deepEqual(plan.extraFiles.map((file) => file.path), ["/old.py"])
  assert.deepEqual(plan.extraDirectories.map((file) => file.path), ["/empty"])
})

test("状态清单缺失时覆盖全部本地文件且 boot.py 不能作为多余文件删除", () => {
  const prepared = {
    config: { ignore: [] },
    directories: [],
    files: [{ path: "/main.py", size: 3, sha256: "hash" }],
  }
  const plan = projectFiles.buildSyncPlan(prepared, {
    entries: [
      { path: "/main.py", type: "file", size: 3 },
      { path: "/boot.py", type: "file", size: 7 },
      { path: "/mpysync.json", type: "file", size: 10 },
    ],
    manifest: null,
  })

  assert.equal(plan.manifestValid, false)
  assert.deepEqual(plan.modified.map((file) => file.path), ["/main.py"])
  assert.deepEqual(plan.protectedFiles.map((file) => file.path), ["/boot.py"])
  assert.deepEqual(plan.extraFiles, [])
  assert.deepEqual(plan.manifest.files, { "main.py": { size: 3, sha256: "hash" } })
})

test("差异同步识别阻碍本地文件与目录创建的设备路径冲突", () => {
  const prepared = {
    config: { ignore: [] },
    directories: ["/lib"],
    files: [
      { path: "/lib/a.py", size: 1, sha256: "a" },
      { path: "/main.py", size: 1, sha256: "main" },
    ],
  }
  const plan = projectFiles.buildSyncPlan(prepared, {
    entries: [
      { path: "/lib", type: "file", size: 1 },
      { path: "/main.py", type: "dir", size: 0 },
      { path: "/main.py/old.py", type: "file", size: 1 },
    ],
    manifest: null,
  })

  assert.deepEqual(plan.conflicts.map((entry) => entry.path), [
    "/lib",
    "/main.py/old.py",
    "/main.py",
  ])
})

test("差异同步拒绝不存在的 sync_folder", async () => {
  const project = buildLocalProject([
    localFileContent("demo/mpysync.conf", JSON.stringify({ sync_folder: "src", ignore: [] })),
    localFileContent("demo/main.py", "print('outside')"),
  ])

  await assert.rejects(projectFiles.prepareDiffSync(project), /sync_folder.*src.*不存在/)
})

test("设备中被忽略文件的父目录不会被视为多余目录", () => {
  const plan = projectFiles.buildSyncPlan({
    config: { ignore: ["*.log"] },
    directories: [],
    files: [],
  }, {
    entries: [
      { path: "/logs", type: "dir", size: 0 },
      { path: "/logs/debug.log", type: "file", size: 4 },
    ],
    manifest: { version: 1, files: {} },
  })

  assert.deepEqual(plan.extraFiles, [])
  assert.deepEqual(plan.extraDirectories, [])
})
