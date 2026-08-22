const marker = "__MPY_TOOL__"

// 解析通用 Raw REPL 工具输出中的 JSON 结果。
export function parseToolResult(output) {
  const line = output.split(/\r?\n/).find((item) => item.startsWith(marker))
  if (!line) throw new Error("设备没有返回有效的工具结果")
  return JSON.parse(line.slice(marker.length))
}

// 为设备端代码生成统一的 JSON 输出语句。
export function resultStatement(expression) {
  return `print("${marker}" + json.dumps(${expression}))`
}
