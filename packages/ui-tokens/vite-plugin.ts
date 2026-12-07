/**
 * Vite plugin for every TCW web app: serves theme-init.js and puts it first in <head>, so the
 * stored theme is set before the first paint (an inline script would break the CSP).
 */
import { readFileSync } from "node:fs";
import type { Plugin } from "vite";

const SOURCE = readFileSync(new URL("./theme-init.js", import.meta.url), "utf8");

export function tcwThemeInit(): Plugin {
  return {
    name: "tcw-theme-init",
    configureServer(server) {
      server.middlewares.use("/theme-init.js", (_req, res) => {
        res.setHeader("Content-Type", "text/javascript");
        res.end(SOURCE);
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "theme-init.js", source: SOURCE });
    },
    transformIndexHtml: () => [{ tag: "script", attrs: { src: "/theme-init.js" }, injectTo: "head-prepend" }],
  };
}
