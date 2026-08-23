export function nextRandomProgress(current, random = Math.random) {
  return Math.min(95, current + 1 + Math.floor(random() * 8))
}

export function flashWriteProgress(written, total) {
  return total ? Math.floor(written * 100 / total) : 0
}

export async function runFlashSteps(eraseBeforeWrite, erase, write) {
  if (eraseBeforeWrite) await erase()
  await write()
}
