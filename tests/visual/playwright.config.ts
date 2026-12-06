/**
 * Visuelle Baseline der bestehenden Apps (Phase B0 des Plattform-Umbaus).
 *
 * Läuft nur lokal: Die Server starten mit Kopien der echten Datenbanken (enthalten Namen, das
 * Repo ist öffentlich) und die Bilder hängen an Schriften und Rendering dieses Rechners.
 * Datenbank-Kopien liegen in tests/visual/.data, Bilder in tests/visual/__baseline__ (beide gitignored).
 * Ablauf: `npm run visual:fixtures` (einmal), `npm run visual:update` (Baseline), `npm run visual`.
 */
import { defineConfig } from "@playwright/test";

const ROOT = new URL("../../", import.meta.url).pathname;
const DATA = `${ROOT}tests/visual/.data`;
const RUN = `${ROOT}tests/visual/.run`;

// Eigene Ports, damit `npm run dev` und die Live-Ports nicht stören.
export const PORTS = { public: 18092, admin: 18093, waidcup: 18096, helfer: 13108, helferAdmin: 13109 };

const COMMON_ENV = {
  IC_DB_PATH: `${RUN}/ic_teams.sqlite`,
  IC_ENABLE_JOBS: "false",
  IC_PUBLIC_PORT: String(PORTS.public),
  IC_ADMIN_PORT: String(PORTS.admin),
  IC_WAIDCUP_PORT: String(PORTS.waidcup),
  IC_PUBLIC_HOST: "127.0.0.1",
  IC_WAIDCUP_HOST: "127.0.0.1",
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
      // Frische Kopien je Lauf: Admin, Waidcup und Helfer öffnen schreibend und legen Schema an.
      command: `mkdir -p ${RUN} && cp ${DATA}/ic_teams.sqlite ${DATA}/helfer.sqlite ${RUN}/ && rm -f ${RUN}/*.sqlite-wal ${RUN}/*.sqlite-shm && ${tsx("products/spielbetrieb/server/src/index.ts")}`,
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
        HELFER_DB_PATH: `${RUN}/helfer.sqlite`,
        HELFER_HOST: "127.0.0.1",
        HELFER_PUBLIC_PORT: String(PORTS.helfer),
        HELFER_ADMIN_PORT: String(PORTS.helferAdmin),
        HELFER_TEAMS_URL: `http://127.0.0.1:${PORTS.public}/api/teams`,
      },
      reuseExistingServer: false,
    },
  ],
});
