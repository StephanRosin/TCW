import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { tcwThemeInit } from "@tcw/ui-tokens/vite-plugin";

import { validate } from "./src/features/guide/validate.js";

validate();
const PUBLIC_API_TARGET = process.env.IC_PUBLIC_API_URL ?? "http://localhost:8090";

export default defineConfig({
  plugins: [react(), tcwThemeInit()],
  server: {
    port: 5173,
    proxy: {
      "/api": { target: PUBLIC_API_TARGET, changeOrigin: true },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: true,
  },
});
