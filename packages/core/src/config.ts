/**
 * Laufzeitkonfiguration aus Umgebungsvariablen mit sicheren Defaults.
 *
 * Pfade werden relativ zum Repository-Wurzelverzeichnis aufgelöst, damit die
 * Konfiguration unabhängig vom aktuellen Arbeitsverzeichnis (cwd) funktioniert.
 */
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { existsSync, readFileSync } from "node:fs";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

let dotEnvLoaded = false;

/**
 * Lädt `.env` aus dem Repo-Wurzelverzeichnis in process.env (nur fehlende
 * Schlüssel). Hält Secrets wie GotCourts-Zugangsdaten aus dem Code/Repo heraus
 * (.env ist gitignored). Einmal pro Prozess.
 */
function loadDotEnv(): void {
  if (dotEnvLoaded) return;
  dotEnvLoaded = true;
  const envPath = resolve(REPO_ROOT, ".env");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

function readNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new TypeError(`Umgebungsvariable ${name} muss eine Zahl sein, war: "${raw}".`);
  }
  return value;
}

function readPath(name: string, fallbackRelative: string): string {
  const raw = process.env[name];
  if (raw && raw.trim() !== "") {
    return resolve(raw);
  }
  return resolve(REPO_ROOT, fallbackRelative);
}

function readBoolean(name: string, fallback: boolean): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  if (raw === undefined || raw === "") {
    return fallback;
  }
  return raw === "true" || raw === "1" || raw === "yes";
}

export interface AppConfig {
  repoRoot: string;
  dataDir: string;
  /** PostgreSQL connection; required by every app (openTcwDb). Never logged. */
  databaseUrl: string;
  i18nDir: string;
  publicPort: number;
  adminPort: number;
  publicHost: string;
  adminHost: string;
  swisstennisTimeoutMs: number;
  swisstennisCacheTtlSeconds: number;
  /** Cache-TTL der IC-Ergebnisse (Begegnungen/Teams): bewusst lang, da Resultate stabil sind. */
  resultsCacheTtlSeconds: number;
  enableBackgroundJobs: boolean;
  resolvePlayerUrls: boolean;
  /** Origin des Admins, wie der Browser ihn sieht (Passkeys, CSRF); Default = Vite-Dev-Server. */
  adminOrigin: string;
  /** Adresse des Reverse-Proxys, dessen X-Real-IP gilt (leer = keiner). */
  trustedProxy: string;
  /** GotCourts-Zugangsdaten für die Platzbelegung (leer = Funktion deaktiviert). */
  gotcourtsEmail: string;
  gotcourtsPassword: string;
  gotcourtsClubId: number;
  gotcourtsTimeoutMs: number;
  /** meteo-hub für das Wetter auf der Startseite (leer = keine Wetterzeile) und die Postleitzahl des Clubs. */
  meteoHubUrl: string;
  meteoPlz: number;
  /** Waidcup-Website: Port und angezeigtes Turnier (Test-ID einsetzbar). */
  waidcupPort: number;
  waidcupHost: string;
  waidcupTournamentId: number;
  /** Passwort der Waidcup-Adminseite (leer = Adminseite deaktiviert). Nur Server-Env. */
  waidcupAdminPassword: string;
  /** Pfad zur SQLite-DB der CM-Platz-App (bestätigte CM-Termine; leer = aus). */
  cmPlatzDbPath: string;
  /** Wurzel der Waidcup-Fotogalerie (<jahr>/<tag>/{thumb,large}); fehlt sie, bleibt der Tab leer. */
  waidcupGalleryDir: string;
  /** Mail (C4a): off | mailpit | brevo | mailjet. off queues and drops after the deadline; never logs mail content. */
  mail: MailConfig;
}

export interface MailConfig {
  mode: "off" | "mailpit" | "brevo" | "mailjet";
  from: string;
  fromName: string;
  /** Origin of the Helfer app; the links in mails point there. Required unless mode is off. */
  helferOrigin: string;
  /** Brevo API key from the env only (never in a file in the repo). */
  brevoApiKey: string;
  /** Mailjet API key and secret, from the env only. */
  mailjetApiKey: string;
  mailjetSecretKey: string;
  mailpitUrl: string;
}

function readMailConfig(): MailConfig {
  const raw = process.env.MAIL_MODE?.trim() || "off";
  if (raw !== "off" && raw !== "mailpit" && raw !== "brevo" && raw !== "mailjet") throw new Error(`MAIL_MODE: unbekannter Wert ${raw} (off, mailpit, brevo, mailjet)`);
  const origin = process.env.HELFER_ORIGIN?.trim() ?? "";
  const config: MailConfig = {
    mode: raw,
    from: process.env.MAIL_FROM?.trim() ?? "",
    fromName: process.env.MAIL_FROM_NAME?.trim() || "TC Waidberg",
    // Only parsed when mail is on: a broken value must not stop a process that sends nothing.
    helferOrigin: raw !== "off" && origin ? new URL(origin).origin : "",
    brevoApiKey: process.env.BREVO_API_KEY?.trim() ?? "",
    mailjetApiKey: process.env.MAILJET_API_KEY?.trim() ?? "",
    mailjetSecretKey: process.env.MAILJET_SECRET_KEY?.trim() ?? "",
    mailpitUrl: process.env.MAILPIT_URL?.trim() || "http://127.0.0.1:8025",
  };
  if (config.mode !== "off" && (!config.from || !config.helferOrigin)) throw new Error("MAIL_MODE verlangt MAIL_FROM und HELFER_ORIGIN.");
  if (config.mode === "brevo" && !config.brevoApiKey) throw new Error("MAIL_MODE=brevo verlangt BREVO_API_KEY.");
  if (config.mode === "mailjet" && (!config.mailjetApiKey || !config.mailjetSecretKey)) throw new Error("MAIL_MODE=mailjet verlangt MAILJET_API_KEY und MAILJET_SECRET_KEY.");
  if ((config.mode === "brevo" || config.mode === "mailjet") && !config.helferOrigin.startsWith("https://")) throw new Error(`MAIL_MODE=${config.mode} verlangt HELFER_ORIGIN mit https.`);
  return config;
}

export function loadConfig(): AppConfig {
  loadDotEnv();
  const dataDir = readPath("IC_DATA_DIR", "data");
  return {
    repoRoot: REPO_ROOT,
    dataDir,
    databaseUrl: process.env.DATABASE_URL?.trim() ?? "",
    i18nDir: readPath("IC_I18N_DIR", "data/i18n"),
    publicPort: readNumber("IC_PUBLIC_PORT", 8090),
    adminPort: readNumber("IC_ADMIN_PORT", 8091),
    publicHost: process.env.IC_PUBLIC_HOST?.trim() || "0.0.0.0",
    adminHost: process.env.IC_ADMIN_HOST?.trim() || "127.0.0.1",
    swisstennisTimeoutMs: readNumber("IC_SWISSTENNIS_TIMEOUT_MS", 20_000),
    swisstennisCacheTtlSeconds: readNumber("IC_SWISSTENNIS_CACHE_TTL", 7_200),
    // IC-Ergebnisse werden nur einmal täglich neu von Swisstennis geladen (86400 s).
    resultsCacheTtlSeconds: readNumber("IC_RESULTS_CACHE_TTL", 86_400),
    enableBackgroundJobs: readBoolean("IC_ENABLE_JOBS", true),
    // Link-Auflösung standardmässig aus (schont MyTennis); in Produktion aktivierbar.
    resolvePlayerUrls: readBoolean("IC_RESOLVE_PLAYER_URLS", false),
    // Normalised (no trailing slash or path): the Origin check and the passkey origin compare exactly.
    adminOrigin: new URL(process.env.ADMIN_ORIGIN?.trim() || "http://localhost:5174").origin,
    trustedProxy: process.env.TRUSTED_PROXY?.trim() ?? "",
    gotcourtsEmail: process.env.GC_EMAIL?.trim() ?? "",
    gotcourtsPassword: process.env.GC_PASSWORD ?? "",
    gotcourtsClubId: readNumber("GC_CLUB_ID", 193),
    gotcourtsTimeoutMs: readNumber("GC_TIMEOUT_SECONDS", 20) * 1000,
    meteoHubUrl: (process.env.METEO_HUB_URL?.trim() ?? "").replace(/\/$/, ""),
    meteoPlz: readNumber("METEO_PLZ", 8037),
    waidcupPort: readNumber("IC_WAIDCUP_PORT", 8096),
    waidcupHost: process.env.IC_WAIDCUP_HOST?.trim() || "0.0.0.0",
    waidcupTournamentId: readNumber("WAIDCUP_TOURNAMENT_ID", 158138),
    waidcupAdminPassword: process.env.WAIDCUP_ADMIN_PASSWORD ?? "",
    cmPlatzDbPath: process.env.CM_PLATZ_DB_PATH?.trim() ?? "",
    waidcupGalleryDir: readPath("WAIDCUP_GALLERY_DIR", `${process.env.HOME ?? "."}/waidcup-gallery`),
    mail: readMailConfig(),
  };
}
