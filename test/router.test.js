import assert from "node:assert/strict"
import test from "node:test"
import { createMemoryHistory, createRouter } from "vue-router"
import { routes } from "../src/router/routes.js"
import { toolRouteName, tools } from "../src/tools/registry.js"

function routeAt(path) {
  return routes.find((route) => route.path === path)
}

test("根路径和未知路径使用设备文件页面作为默认入口", () => {
  assert.deepEqual(routeAt("/").redirect, { name: "device-files" })
  assert.equal(routeAt("/:pathMatch(.*)*").redirect, "/device-files")
})

test("页面和工具路由名称、完整路径均不重复", () => {
  const names = []
  const paths = []
  for (const route of routes) {
    if (route.name) names.push(route.name)
    if (!route.children && !route.path.includes(":")) paths.push(route.path)
    for (const child of route.children || []) {
      if (child.name) names.push(child.name)
      paths.push(`${route.path}/${child.path}`.replace(/\/$/, ""))
    }
  }
  assert.equal(new Set(names).size, names.length)
  assert.equal(new Set(paths).size, paths.length)
})

test("每个注册工具都有所属工具组下的独立子路由", () => {
  for (const tool of tools) {
    const parent = routeAt(`/tools/${tool.group}`)
    assert.ok(parent, `${tool.id} 缺少工具组路由`)
    const child = parent.children.find((route) => route.meta?.toolId === tool.id)
    assert.ok(child, `${tool.id} 缺少工具子路由`)
    assert.equal(child.path, tool.id)
    assert.equal(child.name, toolRouteName(tool))
    assert.equal(child.component, tool.component)
  }
})

test("工具 URL 可解析到独立子路由并继承工具组元数据", () => {
  const router = createRouter({ history: createMemoryHistory(), routes })
  for (const tool of tools) {
    const resolved = router.resolve(`/tools/${tool.group}/${tool.id}`)
    assert.equal(resolved.name, toolRouteName(tool))
    assert.equal(resolved.meta.toolId, tool.id)
    assert.equal(resolved.meta.toolGroup, tool.group)
    assert.equal(resolved.meta.workspace, `${tool.group}-tools`)
  }
})

test("设置页面使用独立工作区路由", () => {
  const settings = routeAt("/settings")
  assert.equal(settings.name, "settings")
  assert.equal(settings.meta.workspace, "settings")
  assert.equal(typeof settings.component, "function")
})

test("关于与版本页面使用独立工作区路由", () => {
  const about = routeAt("/about")
  assert.equal(about.name, "about")
  assert.equal(about.meta.workspace, "about")
  assert.equal(typeof about.component, "function")
})

test("页面导航不会要求自动收起设备终端", () => {
  const router = createRouter({ history: createMemoryHistory(), routes })
  for (const route of router.getRoutes()) {
    assert.notEqual(route.meta.collapseTerminal, true, `${route.path} 不应自动收起设备终端`)
  }
})
test("工具子路由直接使用动态导入函数", () => {
  for (const tool of tools) {
    assert.equal(typeof tool.component, "function", `${tool.id} 不应使用 defineAsyncComponent 包装路由组件`)
  }
})
