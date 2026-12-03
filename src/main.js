import { createApp } from "vue"
import App from "./App.vue"
import { preferences } from "./preferences.js"
import { router } from "./router/index.js"
import { initThemeController } from "./theme.js"
import "element-plus/theme-chalk/dark/css-vars.css"
import "@xterm/xterm/css/xterm.css"
import "./styles.css"

initThemeController(preferences)
createApp(App).use(router).mount("#app")
