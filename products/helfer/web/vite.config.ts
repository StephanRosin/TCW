import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { tcwThemeInit } from "@tcw/ui-tokens/vite-plugin";

const API_TARGET = process.env.HELFER_API_URL ?? "http://localhost:3110";

export default defineConfig({
  plugins: [react(), tcwThemeInit()],
  server: { port: 5175, proxy: { "/api": { target: API_TARGET, changeOrigin: false } } },
  build: { outDir: "dist", sourcemap: true },
});
