import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { tcwThemeInit } from "@tcw/ui-tokens/vite-plugin";

// Im Dev-Betrieb hängt alles am Admin-Port; er liefert auch die öffentliche Auswertung.
const HELFER_API_TARGET = process.env.HELFER_API_URL ?? "http://localhost:3109";

export default defineConfig({
  plugins: [react(), tcwThemeInit()],
  server: { port: 5178, proxy: { "/api": { target: HELFER_API_TARGET, changeOrigin: true } } },
  build: { outDir: "dist" },
});
