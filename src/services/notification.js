import { ElNotification } from "element-plus"
import "element-plus/es/components/notification/style/css"
import { preferences } from "../preferences.js"

const defaultTitles = {
  success: "操作成功",
  error: "操作失败",
  warning: "请注意",
  info: "操作提示",
}

export function notify(type, message, title = defaultTitles[type]) {
  ElNotification({
    type,
    title,
    message: String(message || ""),
    position: preferences.notificationPosition,
    progress: true,
    duration: preferences.notificationDuration * 1000,
  })
}

export const notifySuccess = (message, title) => notify("success", message, title)
export const notifyWarning = (message, title) => notify("warning", message, title)
export const notifyInfo = (message, title) => notify("info", message, title)
export const notifyError = (error, title) => notify("error", error instanceof Error ? error.message : error, title)
