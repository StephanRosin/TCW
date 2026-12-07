/**
 * Visuelle Baseline der bestehenden Apps (Phase B0 des Plattform-Umbaus).
 *
 * Läuft nur lokal: Die Server starten mit einer Kopie der echten Datenbank (enthält Namen, das
 * Repo ist öffentlich) und die Bilder hängen an Schriften und Rendering dieses Rechners.
 * Bilder liegen in tests/visual/__baseline__ (gitignored).
 *
 * Quelle: ein Dump der Live-Datenbank, einmal in einen lokalen Wegwerf-PostgreSQL eingespielt als
 * Datenbank `tcw_visual_source` (Rollen aus packages/db/sql/roles.sql zuerst). Jeder Lauf kopiert sie
 * nach `tcw_visual` (fresh-db.ts). VISUAL_PG_URL = Superuser-Verbindung zu diesem Server.
 * Ablauf: `npm run visual:update` (Baseline), `npm run visual`.
 */
import { defineConfig } from "@playwright/test";

const ROOT = new URL("../../", import.meta.url).pathname;
const RUN = `${ROOT}tests/visual/.run`;
const PG_URL = process.env.VISUAL_PG_URL ?? "";
const DATABASE_URL = PG_URL && Object.assign(new URL(PG_URL), { pathname: "/tcw_visual" }).toString();

// Eigene Ports, damit `npm run dev` und die Live-Ports nicht stören.
export const PORTS = { public: 18092, admin: 18093, waidcup: 18096, helfer: 13108, helferAdmin: 13109 };
/** Session token of the seeded baseline admin (fresh-db.ts); only in the throwaway tcw_visual. */
export const VISUAL_ADMIN_SESSION = "visual-baseline-admin-session";

const COMMON_ENV = {
  DATABASE_URL,
  IC_ENABLE_JOBS: "false",
  IC_PUBLIC_PORT: String(PORTS.public),
  IC_ADMIN_PORT: String(PORTS.admin),
  IC_WAIDCUP_PORT: String(PORTS.waidcup),
  IC_PUBLIC_HOST: "127.0.0.1",
  IC_WAIDCUP_HOST: "127.0.0.1",
  ADMIN_ORIGIN: `http://127.0.0.1:${PORTS.admin}`,
  // Keine Fremdabrufe aus den Servern: Galerie leer, GotCourts ohne Zugang.
  WAIDCUP_GALLERY_DIR: `${RUN}/keine-galerie`,
  GC_EMAIL: "",
  GC_PASSWORD: "",
};

const tsx = (entry: string): string => `node_modules/.bin/tsx ${entry}`;

export default defineConfig({
  testDir: ".",
  snapshotPathTemplate: "{testDir}/__baseline__/{projectName}/{arg}{ext}",
  fullyParallel: false,
  workers: 1,
  // Die Selbstbremse gegen das Rate-Limit der Server wartet bis zu einer Minute.
  timeout: 120_000,
  reporter: [["list"]],
  expect: { toHaveScreenshot: { maxDiffPixels: 0, animations: "disabled", caret: "hide" } },
  use: {
    deviceScaleFactor: 1,
    locale: "de-CH",
    timezoneId: "Europe/Zurich",
    reducedMotion: "reduce",
    launchOptions: { executablePath: process.env.CHROMIUM_BIN ?? "/usr/bin/chromium" },
  },
  // Drei Breiten, weil die Seiten auf Handy, Tablet und Desktop unterschiedlich umbrechen.
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 900 } } },
    { name: "tablet", use: { viewport: { width: 820, height: 1180 }, hasTouch: true } },
    { name: "mobile", use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
  ],
  // Reihenfolge zählt: der Helfer-Abgleich liest beim Start /api/teams des Public-Servers.
  webServer: [
    {
      // Frische Datenbank je Lauf: Admin, Waidcup und Helfer schreiben.
      command: `${tsx("tests/visual/fresh-db.ts")} && ${tsx("products/spielbetrieb/server/src/index.ts")}`,
      cwd: ROOT,
      url: `http://127.0.0.1:${PORTS.public}/api/health`,
      env: COMMON_ENV,
      reuseExistingServer: false,
    },
    {
      command: tsx("products/admin/server/src/index.ts"),
      cwd: ROOT,
      url: `http://127.0.0.1:${PORTS.admin}/api/health`,
      env: COMMON_ENV,
      reuseExistingServer: false,
    },
    {
      command: tsx("products/waidcup/server/src/index.ts"),
      cwd: ROOT,
      url: `http://127.0.0.1:${PORTS.waidcup}/`,
      env: COMMON_ENV,
      reuseExistingServer: false,
    },
    {
      command: tsx("products/helferpunkte/server/src/index.ts"),
      cwd: ROOT,
      url: `http://127.0.0.1:${PORTS.helfer}/api/auswertung`,
      env: {
        DATABASE_URL,
        HELFER_HOST: "127.0.0.1",
        HELFER_PUBLIC_PORT: String(PORTS.helfer),
        HELFER_ADMIN_PORT: String(PORTS.helferAdmin),
        HELFER_TEAMS_URL: `http://127.0.0.1:${PORTS.public}/api/teams`,
      },
      reuseExistingServer: false,
    },
  ],
});
