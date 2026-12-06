/**
 * API parity SQLite vs PostgreSQL (B3 golden test).
 *
 *   TCW_TEST_PG_URL=postgres://postgres:…@127.0.0.1:55434/postgres \
 *   PARITY_SQLITE=tests/visual/.data/ic_teams.sqlite tsx tests/parity/api-parity.ts
 *
 * Copies the SQLite file into a fresh PostgreSQL database (B1 copier), builds the public, admin and
 * Waidcup apps once per backend (on PostgreSQL each with its own login role from roles.sql, so a
 * missing privilege fails here) and compares every GET /api route as JSON (status >= 400 fails), then runs the
 * same admin writes on both and compares the routes and all tables again. Network is blocked:
 * routes that need Swisstennis, GotCourts or the webcam are listed in NO_DB and skipped.
 * Real data stays local (the repo is public); exits 1 on any difference.
 */
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";
import { isDeepStrictEqual } from "node:util";
import Database from "better-sqlite3";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import { loadConfig, openDatabase, type AppConfig } from "@tcw/core";
import { copySqliteToPg, verifySqliteVsPg } from "@tcw/db";
import { TEST_TEMPLATE_DB } from "@tcw/core/test-db";
import { buildPublicApp } from "../../products/spielbetrieb/server/src/app.js";
import { buildAdminApp } from "../../products/admin/server/src/app.js";
import { buildWaidcupApp } from "../../products/waidcup/server/src/app.js";

const adminUrl = process.env.TCW_TEST_PG_URL;
const source = process.env.PARITY_SQLITE;
if (!adminUrl || !source) {
  console.error("Aufruf: TCW_TEST_PG_URL=… PARITY_SQLITE=<ic_teams.sqlite> tsx tests/parity/api-parity.ts");
  process.exit(1);
}

/** GET routes that never touch the database (network, files, clock). */
const NO_DB = [
  /^\/api\/health$/, /^\/api\/(ic|tc)\//, /^\/api\/webcam$/, /^\/api\/courts$/, /^\/api\/waidcup\/gallery$/,
  /^\/api\/actions\/update-klassierung\/status$/, /^\/api\/waidcup\/admin\/session$/,
];

// Both backends see the same clock, so timestamps the services write from JS are comparable.
mock.timers.enable({ apis: ["Date"], now: Date.now() });

globalThis.fetch = async (input) => {
  const url = input instanceof Request ? input.url : input.toString();
  throw new Error(`Netzwerk im Paritätstest gesperrt: ${url}`);
};

type App = { name: string; app: FastifyInstance; cookie?: string };
type Backend = { label: string; apps: App[] };

/** Full GET paths from Fastify's route tree print. */
function getRoutes(app: FastifyInstance): string[] {
  const stack: string[] = [];
  const routes: string[] = [];
  for (const line of app.printRoutes({ commonPrefix: false }).split("\n")) {
    const match = /^([│ ]*)(?:├── |└── )(\S+) \(([^)]*)\)/.exec(line);
    if (!match) continue;
    const depth = match[1].length / 4;
    stack.length = depth;
    stack.push(match[2]);
    if (match[3].split(", ").includes("GET")) routes.push(stack.join(""));
  }
  return routes.filter((route) => route.startsWith("/api/"));
}

type RoleUrls = { public: string; admin: string; waidcup: string };

async function build(label: string, config: AppConfig, urls?: RoleUrls): Promise<Backend> {
  const apps: App[] = [
    { name: "public", app: await buildPublicApp({ ...config, databaseUrl: urls?.public ?? "" }) },
    { name: "admin", app: await buildAdminApp({ ...config, databaseUrl: urls?.admin ?? "" }) },
    { name: "waidcup", app: await buildWaidcupApp({ ...config, databaseUrl: urls?.waidcup ?? "" }) },
  ];
  for (const entry of apps) await entry.app.ready();
  const waidcup = apps[2];
  const login = await waidcup.app.inject({ method: "POST", url: "/api/waidcup/admin/login", payload: { password: "parity" } });
  if (login.statusCode !== 200) throw new Error(`${label}: Waidcup-Login ${login.statusCode}`);
  waidcup.cookie = String(login.headers["set-cookie"]).split(";")[0];
  return { label, apps };
}

async function get(entry: App, url: string): Promise<{ status: number; body: string }> {
  const response = await entry.app.inject({ method: "GET", url, headers: entry.cookie ? { cookie: entry.cookie } : {} });
  return { status: response.statusCode, body: response.body };
}

/** Concrete URLs per route; parametrised routes get real keys from the data. */
function urlsFor(route: string, sqlite: Database.Database): string[] | undefined {
  if (NO_DB.some((pattern) => pattern.test(route))) return [];
  if (route.includes(":")) return undefined;
  if (route === "/api/player-matches") {
    const keys = sqlite.prepare("SELECT DISTINCT s1p1_key AS k FROM player_matches WHERE s1p1_key IS NOT NULL ORDER BY k LIMIT 5").all() as Array<{ k: string }>;
    return ["/api/player-matches", ...keys.map((row) => `/api/player-matches?key=${encodeURIComponent(row.k)}`)];
  }
  if (route === "/api/player-matches/suggest") {
    // Under 3 characters the service answers without a query; take real fragments in mixed case.
    const names = sqlite.prepare("SELECT name FROM players WHERE length(name) >= 6 ORDER BY id LIMIT 3").all() as Array<{ name: string }>;
    const fragments = names.flatMap(({ name }) => [name.slice(0, 3).toUpperCase(), name.slice(2, 6).toLowerCase()]);
    return ["", "a", "%%%", "___", "o'x", String.raw`a\b`, ...fragments].map((q) => `${route}?q=${encodeURIComponent(q)}`);
  }
  if (route === "/api/players/members") {
    return ["", "a", "Mü", "MEIER", "%"].map((q) => `${route}?q=${encodeURIComponent(q)}`);
  }
  return [route];
}

let failures = 0;
function report(what: string, a: { status: number; body: string }, b: { status: number; body: string }): void {
  if (a.status >= 400 || b.status >= 400) {
    failures += 1;
    console.error(`FEHLERSTATUS ${what}: ${a.status} / ${b.status}`);
    return;
  }
  const same = a.status === b.status && (a.body === b.body || isDeepStrictEqual(safeJson(a.body), safeJson(b.body)));
  if (same && a.body !== b.body) console.log(`  (gleich nach JSON, Bytes verschieden: ${what})`);
  if (same) return;
  failures += 1;
  const index = [...a.body].findIndex((ch, i) => ch !== b.body[i]);
  console.error(`ABWEICHUNG ${what}: ${a.status} vs ${b.status} ab Zeichen ${index}\n  sqlite: ${a.body.slice(Math.max(0, index - 80), index + 160)}\n  pg:     ${b.body.slice(Math.max(0, index - 80), index + 160)}`);
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function compareAll(backends: [Backend, Backend], sqlite: Database.Database, phase: string): Promise<number> {
  let compared = 0;
  for (let i = 0; i < backends[0].apps.length; i += 1) {
    const [a, b] = [backends[0].apps[i], backends[1].apps[i]];
    for (const route of getRoutes(a.app)) {
      const urls = urlsFor(route, sqlite);
      if (urls === undefined) {
        failures += 1;
        console.error(`KEIN FALL für ${a.name} GET ${route} — in urlsFor oder NO_DB eintragen.`);
        continue;
      }
      for (const url of urls) {
        report(`${phase} ${a.name} ${url}`, await get(a, url), await get(b, url));
        compared += 1;
      }
    }
  }
  return compared;
}

/** The same admin writes on both backends; each step must answer identically. */
async function writeSequence(backends: [Backend, Backend]): Promise<void> {
  const send = async (appIndex: number, method: "POST" | "PUT" | "DELETE", url: string, payload?: unknown): Promise<void> => {
    const [a, b] = backends.map((backend) => backend.apps[appIndex]);
    const results = [];
    for (const entry of [a, b]) {
      const response = await entry.app.inject({ method, url, payload: payload as never, headers: entry.cookie ? { cookie: entry.cookie } : {} });
      results.push({ status: response.statusCode, body: response.body });
    }
    report(`Schreiben ${method} ${url}`, results[0], results[1]);
    console.log(`  ${method} ${url} -> ${results[0].status}`);
    if (results[0].status >= 400) {
      failures += 1;
      console.error(`SCHREIBEN FEHLGESCHLAGEN ${method} ${url}: ${results[0].body.slice(0, 200)}`);
    }
  };
  const adminGet = async (url: string): Promise<unknown> => JSON.parse((await get(backends[0].apps[1], url)).body);

  const team = { gender: "Damen", category: "Aktiv", liga: "3. Liga", teamziel: "Klassenerhalt", trainingstag: "Mi" };
  await send(1, "POST", "/api/teams", team);
  const teams = (await adminGet("/api/teams")) as { items: Array<{ id: number }> };
  const newTeam = Math.max(...teams.items.map((t) => t.id));
  await send(1, "PUT", `/api/teams/${newTeam}`, { ...team, liga: "2. Liga" });

  type Player = { id: number; name: string; klassierung: string; mytennisId: string; teamId: number; captainStatus: number };
  const players = (await adminGet("/api/players")) as { items: Player[] };
  const first = players.items[0];
  // A MyTennis id avoids the profile lookup (network is blocked).
  const playerBody = (p: Player, changes: Partial<Record<string, unknown>>) => ({
    name: p.name, klassierung: p.klassierung, mytennisId: p.mytennisId || "999001", team_id: p.teamId, captain_status: p.captainStatus, ...changes,
  });
  if (first) await send(1, "PUT", `/api/players/${first.id}`, playerBody(first, { captain_status: 1, team_id: newTeam }));
  await send(1, "POST", "/api/players", { name: "Paritaet Test", klassierung: "R5", mytennisId: "999002", team_id: newTeam, captain_status: 0 });

  type Slot = { day: string; timeFrom: string; timeTo: string; courtNumber: number; teamId: number | null; labelOverride: string };
  const slots = (await adminGet("/api/training-slots")) as { items: Slot[] };
  await send(1, "POST", "/api/training-slots/bulk", {
    items: slots.items.map((slot, i) => ({
      day: slot.day, time_from: slot.timeFrom, time_to: slot.timeTo, court_number: slot.courtNumber,
      team_id: i === 0 ? newTeam : slot.teamId, label_override: slot.labelOverride,
    })),
  });

  type Change = { id: number; playerName: string; myTennisID: string; oldKlassierung: string; newKlassierung: string; changedAt: string };
  const changes = (await adminGet("/api/ranking-changes")) as { items: Change[] };
  const c = changes.items[0];
  if (c) {
    await send(1, "PUT", `/api/ranking-changes/${c.id}`, {
      player_name: c.playerName, myTennisID: c.myTennisID, old_klassierung: c.oldKlassierung, new_klassierung: "R1", changed_at: c.changedAt,
    });
  }
  if (changes.items[1]) await send(1, "DELETE", `/api/ranking-changes/${changes.items[1].id}`);

  type Tournament = { name: string; swisstennisTournamentId: number; active: boolean; sortOrder: number };
  const tournaments = (await adminGet("/api/tournaments")) as { items: Tournament[] };
  await send(1, "POST", "/api/tournaments", {
    items: tournaments.items.map((t, i) => ({
      name: t.name, swisstennis_tournament_id: t.swisstennisTournamentId, active: t.active !== (i === 0) ? 1 : 0, sort_order: t.sortOrder,
    })),
  });

  await send(1, "PUT", "/api/settings", { showTraining: false, showMatches: true });

  const desk = JSON.parse((await get(backends[0].apps[2], "/api/waidcup/admin/desk")).body) as { persons?: Array<{ personKey: string }> };
  const person = desk.persons?.[0]?.personKey;
  if (!person) console.log("  (kein Waidcup-Teilnehmer am Empfang: Bezahlt/Anwesend nicht geprüft)");
  if (person) {
    await send(2, "POST", "/api/waidcup/admin/payments", { personKey: person, status: "paid" });
    await send(2, "POST", "/api/waidcup/admin/checkin", { personKey: person, present: false });
  }

  if (first) await send(1, "DELETE", `/api/players/${first.id}`);
  await send(1, "DELETE", `/api/teams/${newTeam}`);
}

const tmp = mkdtempSync(join(tmpdir(), "tcw-parity-"));
const dbName = `tcw_parity_${Date.now()}`;
const pgUrl = new URL(adminUrl);
// The run sets passwords on the app logins: only ever against a local throwaway server.
if (!["localhost", "127.0.0.1", "[::1]"].includes(pgUrl.hostname)) {
  throw new Error(`Paritätstest nur gegen einen lokalen Wegwerf-Server, nicht ${pgUrl.hostname}.`);
}
pgUrl.pathname = `/${dbName}`;
const admin = new pg.Client({ connectionString: adminUrl });
let backends: [Backend, Backend] | undefined;
try {
  const file = join(tmp, "ic_teams.sqlite");
  copyFileSync(source, file);
  openDatabase({ filePath: file }).close(); // brings an older snapshot to the current SQLite schema

  await admin.connect();
  await admin.query(`CREATE DATABASE ${dbName} TEMPLATE ${TEST_TEMPLATE_DB}`);
  const target = new pg.Client({ connectionString: pgUrl.toString() });
  await target.connect();
  const sqlite = new Database(file);
  try {
    await copySqliteToPg({ ic: sqlite }, target);
    // The writing apps run on PostgreSQL only after the cut-over (assertSwitchedToPostgres).
    await target.query("INSERT INTO core.cutover (source) VALUES ('ic')");
  } finally {
    await target.end();
  }

  const base: AppConfig = {
    ...loadConfig(),
    dbFilePath: file,
    databaseUrl: "",
    enableBackgroundJobs: false,
    adminUser: "",
    adminPassword: "",
    waidcupAdminPassword: "parity",
    waidcupGalleryDir: join(tmp, "keine-galerie"),
    cmPlatzDbPath: "",
    gotcourtsEmail: "",
    gotcourtsPassword: "",
  };
  // Throwaway server: the app logins get a random password for this run.
  const password = randomBytes(18).toString("hex");
  const roleUrl = (role: string): string => {
    const url = new URL(pgUrl);
    url.username = role;
    url.password = password;
    return url.toString();
  };
  for (const role of ["tcw_public", "tcw_admin", "tcw_waidcup"]) await admin.query(`ALTER ROLE ${role} PASSWORD '${password}'`);
  backends = [
    await build("sqlite", base),
    await build("pg", base, { public: roleUrl("tcw_public"), admin: roleUrl("tcw_admin"), waidcup: roleUrl("tcw_waidcup") }),
  ];

  const before = await compareAll(backends, sqlite, "vorher");
  await writeSequence(backends);
  const after = await compareAll(backends, sqlite, "nachher");

  const checkClient = new pg.Client({ connectionString: pgUrl.toString() });
  await checkClient.connect();
  try {
    for (const check of await verifySqliteVsPg({ ic: sqlite }, checkClient)) {
      if (!check.ok) {
        failures += 1;
        console.error(`TABELLE ${check.target}: ${check.sourceRows} vs ${check.targetRows} Zeilen, erster Unterschied bei ${check.firstDifference ?? "?"}`);
      }
    }
  } finally {
    await checkClient.end();
  }
  sqlite.close();
  console.log(`Parität: ${before} + ${after} Abfragen verglichen, alle Tabellen geprüft, ${failures} Abweichung(en).`);
} catch (error) {
  console.error(error);
  failures += 1;
} finally {
  for (const backend of backends ?? []) for (const entry of backend.apps) await entry.app.close();
  await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`).catch(() => undefined);
  await admin.end().catch(() => undefined);
  rmSync(tmp, { recursive: true, force: true });
}
process.exitCode = failures > 0 ? 1 : 0;
