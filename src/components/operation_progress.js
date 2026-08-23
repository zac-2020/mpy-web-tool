export function nextRandomProgress(current, random = Math.random) {
  return Math.min(95, current + 1 + Math.floor(random() * 8))
}
