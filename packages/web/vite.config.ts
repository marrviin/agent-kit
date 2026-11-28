import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { defineConfig } from "vite";

// agent-kit 前端（单入口）。base="./"：构建产物用相对路径引用资产，
// 同一份 dist 兼容独立模式与反代前缀。
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "./",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(fileURLToPath(new URL(".", import.meta.url)), "./src"),
    },
  },
  build: {
    outDir: fileURLToPath(new URL("../cli/web-dist", import.meta.url)),
    emptyOutDir: true,
  },
  server: {
    port: Number(process.env.AGENT_KIT_WEB_PORT || 5199),
    proxy: {
      // dev 下 API 代理到本地常驻 serve（agent-kit ui 拉起）或独立后端
      "/agent-kit/api": {
        target: process.env.AGENT_KIT_API_TARGET ?? "http://127.0.0.1:5231",
        rewrite: (p) => p.replace(/^\/agent-kit/, ""),
      },
    },
  },
});
