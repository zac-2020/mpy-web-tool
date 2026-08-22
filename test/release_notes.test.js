import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"
import { releaseNotes } from "../src/release_notes.js"

const packageInfo = JSON.parse(
  await readFile(new URL("../package.json", import.meta.url), "utf8"),
)

test("当前版本存在对应的更新说明", () => {
  assert.ok(releaseNotes.length > 0)
  assert.equal(releaseNotes[0].version, packageInfo.version)
})

test("版本更新说明按日期从新到旧排列", () => {
  const dates = releaseNotes.map((release) => release.date)
  assert.deepEqual(dates, [...dates].sort().reverse())
})

test("版本更新说明结构完整且版本号不重复", () => {
  const versions = new Set()
  for (const release of releaseNotes) {
    assert.match(release.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)
    assert.match(release.date, /^\d{4}-\d{2}-\d{2}$/)
    assert.ok(release.title)
    assert.ok(release.summary)
    assert.ok(release.sections.some((section) => section.items.length > 0))
    assert.ok(!versions.has(release.version), `版本 ${release.version} 重复`)
    versions.add(release.version)
  }
})
