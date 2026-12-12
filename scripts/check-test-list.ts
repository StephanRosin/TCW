/**
 * CI guard: every workspace with a "test" script must be started by the root "test" (or "test:db").
 * Otherwise a new suite could stay green in CI without ever running.
 */
import { readFileSync } from "node:fs";

const root = JSON.parse(readFileSync("package.json", "utf8")) as { workspaces: string[]; scripts: Record<string, string> };
const started = `${root.scripts.test ?? ""} ${root.scripts["test:db"] ?? ""}`;
const missing = root.workspaces
  .map((dir) => JSON.parse(readFileSync(`${dir}/package.json`, "utf8")) as { name: string; scripts?: Record<string, string> })
  .filter((pkg) => pkg.scripts?.test && !started.includes(`-w ${pkg.name} run test`))
  .map((pkg) => pkg.name);

if (missing.length > 0) {
  console.error(`Testsuiten, die "npm test" nicht startet: ${missing.join(", ")}. Im Root-package.json unter "test" ergänzen.`);
  process.exit(1);
}
