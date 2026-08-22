import { defineConfig } from "vite"
import vue from "@vitejs/plugin-vue"
import Components from "unplugin-vue-components/vite"
import { ElementPlusResolver } from "unplugin-vue-components/resolvers"
import packageInfo from "./package.json" with { type: "json" }

export default defineConfig({
  plugins: [
    vue(),
    Components({
      resolvers: [ElementPlusResolver()],
    }),
  ],
  define: {
    __APP_VERSION__: JSON.stringify(packageInfo.version),
  },
  base: "./",
})
