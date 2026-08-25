import { toolRouteName, tools } from "../tools/registry.js"

const ToolGroupView = () => import("../views/tools/ToolGroupView.vue")
const ToolListView = () => import("../views/tools/ToolListView.vue")

function toolChildren(group) {
  return [
    {
      path: "",
      name: `${group}-tools`,
      component: ToolListView,
    },
    ...tools
      .filter((tool) => tool.group === group)
      .map((tool) => ({
        path: tool.id,
        name: toolRouteName(tool),
        component: tool.component,
        meta: { toolId: tool.id },
      })),
  ]
}

export const routes = [
  { path: "/", redirect: { name: "device-files" } },
  {
    path: "/device-files",
    name: "device-files",
    component: () => import("../views/DeviceFilesView.vue"),
    meta: { workspace: "device-files" },
  },
  {
    path: "/firmware",
    name: "firmware",
    component: () => import("../views/FirmwareFlasherView.vue"),
    meta: { workspace: "firmware" },
  },
  {
    path: "/tools/project",
    component: ToolGroupView,
    meta: { workspace: "project-tools", toolGroup: "project" },
    children: toolChildren("project"),
  },
  {
    path: "/tools/debug",
    component: ToolGroupView,
    meta: { workspace: "debug-tools", toolGroup: "debug" },
    children: toolChildren("debug"),
  },
  {
    path: "/settings",
    name: "settings",
    component: () => import("../views/SettingsView.vue"),
    meta: { workspace: "settings" },
  },
  {
    path: "/about",
    name: "about",
    component: () => import("../views/AboutVersionView.vue"),
    meta: { workspace: "about" },
  },
  { path: "/:pathMatch(.*)*", redirect: "/device-files" },
]
