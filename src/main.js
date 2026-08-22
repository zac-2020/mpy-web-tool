import { createApp } from "vue"
import App from "./App.vue"
import "element-plus/theme-chalk/dark/css-vars.css"
import "@xterm/xterm/css/xterm.css"
import "./styles.css"

document.documentElement.classList.add("dark")
createApp(App).mount("#app")
