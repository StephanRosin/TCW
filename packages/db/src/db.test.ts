/**
 * Integration test against a real PostgreSQL: TEST_DATABASE_URL must point to a superuser
 * connection (CI: postgres service container). Without it the test fails instead of skipping,
 * so a missing database can never look like a passing run.
 *
 * Source data is synthetic: the repo is public.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import Database from "better-sqlite3";
import pg from "pg";
import { openDatabase } from "@tcw/core";
// Test-only import of the Helferpunkte schema, so the synthetic source matches the real one.
import { openHelferSqlite } from "../../../products/helferpunkte/server/src/db.js";
import { copyPgToSqlite, copySqliteToPg, migrate, rollbackToSqlite, switchedSources, switchToPostgres, TABLES, verifySqliteVsPg, type Sources } from "./index.js";

const ADMIN_URL = process.env.TEST_DATABASE_URL;
const DB_NAME = `tcw_test_${randomBytes(4).toString("hex")}`;
const tmp = mkdtempSync(join(tmpdir(), "tcw-db-test-"));
let admin: pg.Client;
let client: pg.Client;
let sources: Required<Sources>;

/** One row per table and n, all integers = n (so the foreign keys line up), odd text, NULLs in row 2. */
function fillSynthetic(db: Database.Database, table: string, rows: number): void {
  const columns = db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string; type: string; notnull: number; pk: number }>;
  for (let n = 1; n <= rows; n++) {
    const values = columns.map((column) => {
      // SQLite lets NULL into a non-integer PRIMARY KEY, PostgreSQL does not (production has none).
      if (n === 2 && column.notnull === 0 && column.pk === 0) return null;
      if (column.type === "INTEGER") return n;
      if (column.type === "REAL") return n * 1.5;
      return `Zürich «${column.name}» 'n=${n}' 🎾`;
    });
    db.prepare(`INSERT INTO "${table}" (${columns.map((c) => `"${c.name}"`).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(...values);
  }
}

before(async () => {
  assert.ok(ADMIN_URL, "TEST_DATABASE_URL is not set: these tests need a PostgreSQL superuser connection");
  admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(readFileSync(join(import.meta.dirname, "../sql/roles.sql"), "utf8"));
  // Same as production: C collation, so ORDER BY matches SQLite's byte order.
  await admin.query(`CREATE DATABASE ${DB_NAME} OWNER tcw_migrator TEMPLATE template0 ENCODING 'UTF8' LOCALE 'C'`);
  const url = new URL(ADMIN_URL);
  url.pathname = `/${DB_NAME}`;
  client = new pg.Client({ connectionString: url.toString() });
  await client.connect();

  const ic = openDatabase({ filePath: join(tmp, "ic_teams.sqlite") });
  const helfer = openHelferSqlite(join(tmp, "helfer.sqlite"));
  for (const spec of TABLES) fillSynthetic(spec.source === "ic" ? ic : helfer, spec.table, 2);
  // AUTOINCREMENT has handed out ids up to 10 before (rows deleted since): PostgreSQL must not reuse them.
  ic.prepare("UPDATE sqlite_sequence SET seq = 10 WHERE name = 'teams'").run();
  sources = { ic, helfer };
});

after(async () => {
  sources?.ic.close();
  sources?.helfer.close();
  await client?.end();
  await admin?.query(`DROP DATABASE IF EXISTS ${DB_NAME}`);
  await admin?.end();
  rmSync(tmp, { recursive: true, force: true });
});

test("migrations apply as tcw_migrator and are idempotent", async () => {
  await client.query("SET ROLE tcw_migrator");
  const first = await migrate(client);
  assert.ok(first.applied.includes("0001_initial.sql"));
  const second = await migrate(client);
  assert.deepEqual(second.applied, []);
  await client.query("RESET ROLE");
});

test("shadow role copies everything and the verifier agrees", async () => {
  await client.query("SET ROLE tcw_shadow");
  const counts = await copySqliteToPg(sources, client);
  assert.equal(Object.keys(counts).length, TABLES.length);
  assert.ok(Object.values(counts).every((n) => n === 2));
  const checks = await verifySqliteVsPg(sources, client);
  assert.deepEqual(checks.filter((c) => !c.ok), []);
  // A second run replaces instead of duplicating, and new ids continue after sqlite_sequence.
  await copySqliteToPg(sources, client);
  const { rows } = await client.query<{ id: number }>("INSERT INTO spielbetrieb.teams (gender, category, liga) VALUES ('x', 'x', 'x') RETURNING id");
  assert.equal(rows[0]?.id, 11);
  await client.query("DELETE FROM spielbetrieb.teams WHERE id = 11");
  await client.query("RESET ROLE");
});

test("verifier catches a single changed value", async () => {
  await client.query("UPDATE spielbetrieb.players SET name = name || ' ' WHERE id = 2");
  const bad = (await verifySqliteVsPg(sources, client)).filter((c) => !c.ok);
  assert.equal(bad.length, 1);
  assert.equal(bad[0]?.target, "spielbetrieb.players");
  assert.equal(bad[0]?.firstDifference, "[2]");
  assert.equal(bad[0]?.sourceRows, bad[0]?.targetRows);
});

test("verifier catches a missing row", async () => {
  await client.query("DELETE FROM helferpunkte.einsaetze WHERE person_id = 1");
  const bad = (await verifySqliteVsPg(sources, client)).filter((c) => !c.ok).map((c) => c.target);
  assert.ok(bad.includes("helferpunkte.einsaetze"));
});

test("a new SQLite column or table fails loudly", async () => {
  sources.ic.exec("ALTER TABLE teams ADD COLUMN neu TEXT");
  await assert.rejects(copySqliteToPg(sources, client), /spielbetrieb\.teams: columns differ.*missing in PostgreSQL: neu/);
  sources.ic.exec("ALTER TABLE teams DROP COLUMN neu");
  sources.helfer.exec("CREATE TABLE unbekannt (id INTEGER)");
  await assert.rejects(verifySqliteVsPg(sources, client), /helfer: tables not mapped to PostgreSQL: unbekannt/);
  sources.helfer.exec("DROP TABLE unbekannt");
});

test("only the shadow role may truncate", async () => {
  await client.query("SET ROLE tcw_writer");
  try {
    await assert.rejects(client.query("TRUNCATE spielbetrieb.settings"), /permission denied/);
  } finally {
    await client.query("RESET ROLE");
  }
});

test("a misnamed migration file is an error, not silently skipped", async () => {
  const dir = mkdtempSync(join(tmp, "migrations-"));
  writeFileSync(join(dir, "0002-falsch.sql"), "SELECT 1;");
  await assert.rejects(migrate(client, dir), /NNNN_name\.sql: 0002-falsch\.sql/);
});

test("tcw_reader can read but not write", async () => {
  await client.query("SET ROLE tcw_reader");
  try {
    const { rows } = await client.query<{ n: string }>("SELECT count(*) AS n FROM core.player_registry");
    assert.equal(rows[0]?.n, "2");
    await assert.rejects(client.query("INSERT INTO spielbetrieb.settings (key, value) VALUES ('a', 'b')"), /permission denied/);
  } finally {
    await client.query("RESET ROLE");
  }
});

async function asRole<T>(role: string, run: () => Promise<T>): Promise<T> {
  await client.query(`SET ROLE ${role}`);
  try {
    return await run();
  } finally {
    await client.query("RESET ROLE");
  }
}

test("after the cut-over the shadow copy refuses instead of truncating live data", async () => {
  await asRole("tcw_shadow", () => copySqliteToPg(sources, client));
  await asRole("tcw_migrator", () => client.query("INSERT INTO core.cutover (source) VALUES ('helfer')"));
  try {
    // Written by the app after the switch: the copy must not wipe it.
    await client.query("INSERT INTO helferpunkte.events (id, name, datum, punkte, sortierung) VALUES (99, 'nach Umstellung', '2026-12-06', 1, 99)");
    const before = await client.query<{ n: string }>("SELECT count(*) AS n FROM helferpunkte.events");
    await assert.rejects(asRole("tcw_shadow", () => copySqliteToPg({ helfer: sources.helfer }, client)), /Schattenkopie verweigert: helfer/);
    await assert.rejects(asRole("tcw_shadow", () => copySqliteToPg(sources, client)), /verweigert/);
    const after = await client.query<{ n: string }>("SELECT count(*) AS n FROM helferpunkte.events");
    assert.equal(after.rows[0]?.n, before.rows[0]?.n);
    // The apps cannot lift the marker themselves.
    await assert.rejects(asRole("tcw_admin", () => client.query("DELETE FROM core.cutover")), /permission denied/);
    await assert.rejects(asRole("tcw_shadow", () => client.query("DELETE FROM core.cutover")), /permission denied/);
  } finally {
    await asRole("tcw_migrator", () => client.query("DELETE FROM core.cutover"));
  }
});

test("rollback: PostgreSQL back into fresh SQLite files, verified, ids are never reused", async () => {
  await asRole("tcw_shadow", () => copySqliteToPg(sources, client));
  // What the apps would do after the cut-over: new rows, changes, deletes, an id handed out and dropped.
  const { rows } = await client.query<{ id: number }>("INSERT INTO spielbetrieb.teams (gender, category, liga) VALUES ('x', 'y', 'z') RETURNING id");
  assert.equal(rows[0]?.id, 11);
  await client.query("DELETE FROM spielbetrieb.teams WHERE id = 11");
  await client.query("UPDATE spielbetrieb.players SET name = 'Geändert «neu»' WHERE id = 1");
  await client.query("DELETE FROM helferpunkte.einsaetze WHERE person_id = 2");

  const back = { ic: openDatabase({ filePath: join(tmp, "back-ic.sqlite") }), helfer: openHelferSqlite(join(tmp, "back-helfer.sqlite")) };
  try {
    const counts = await asRole("tcw_shadow", () => copyPgToSqlite(back, client));
    assert.equal(Object.keys(counts).length, TABLES.length);
    const checks = await verifySqliteVsPg(back, client);
    assert.deepEqual(checks.filter((c) => !c.ok), []);
    assert.equal((back.ic.prepare("SELECT name FROM players WHERE id = 1").get() as { name: string }).name, "Geändert «neu»");
    // Id 11 was handed out by PostgreSQL: SQLite continues at 12, as PostgreSQL would.
    const next = back.ic.prepare("INSERT INTO teams (gender, category, liga) VALUES ('x', 'y', 'z')").run();
    assert.equal(Number(next.lastInsertRowid), 12);
    // A second run replaces instead of duplicating.
    back.ic.prepare("DELETE FROM teams WHERE id = 12").run();
    await asRole("tcw_shadow", () => copyPgToSqlite(back, client));
    assert.deepEqual((await verifySqliteVsPg(back, client)).filter((c) => !c.ok), []);
  } finally {
    back.ic.close();
    back.helfer.close();
  }
});

test("Helferpunkte and the TCW apps cannot reach each other's tables", async () => {
  await asRole("tcw_helfer", async () => {
    await client.query("SELECT count(*) FROM helferpunkte.personen");
    await client.query("UPDATE helferpunkte.einstellungen SET wert = wert");
    await assert.rejects(client.query("SELECT count(*) FROM spielbetrieb.teams"), /permission denied/);
    await assert.rejects(client.query("SELECT count(*) FROM core.player_registry"), /permission denied/);
  });
  for (const role of ["tcw_admin", "tcw_waidcup", "tcw_public"]) {
    await asRole(role, async () => {
      await client.query("SELECT count(*) FROM spielbetrieb.teams");
      await assert.rejects(client.query("SELECT count(*) FROM helferpunkte.personen"), /permission denied/);
    });
  }
});

/** Own session as the given role, as the cut-over CLI opens them. */
async function connectAs(role: string, user?: { name: string; password: string }): Promise<pg.Client> {
  const url = new URL(ADMIN_URL as string);
  url.pathname = `/${DB_NAME}`;
  if (user) {
    url.username = user.name;
    url.password = user.password;
  }
  const session = new pg.Client({ connectionString: url.toString(), options: user ? undefined : `-c role=${role}` });
  await session.connect();
  return session;
}

test("cut-over and rollback: live files, markers, app refusal, round trip", async () => {
  const icFile = join(tmp, "cut-ic.sqlite");
  const helferFile = join(tmp, "cut-helfer.sqlite");
  const live = { ic: openDatabase({ filePath: icFile }), helfer: openHelferSqlite(helferFile) };
  for (const spec of TABLES) fillSynthetic(spec.source === "ic" ? live.ic : live.helfer, spec.table, 3);
  const shadow = await connectAs("tcw_shadow");
  const migrator = await connectAs("tcw_migrator");
  try {
    await switchToPostgres(live, shadow, migrator);
    assert.deepEqual(await switchedSources(migrator), ["helfer", "ic"]);
    assert.deepEqual((await verifySqliteVsPg(live, shadow)).filter((c) => !c.ok), []);
    // An app started without DATABASE_URL refuses the frozen file instead of writing into it.
    assert.throws(() => openDatabase({ filePath: icFile }), /auf PostgreSQL umgezogen: DATABASE_URL fehlt/);
    assert.throws(() => openDatabase({ filePath: icFile, readonly: true }), /umgezogen/);
    assert.throws(() => openHelferSqlite(helferFile), /umgezogen/);
    // Second switch and the nightly copy both refuse.
    await assert.rejects(switchToPostgres(live, shadow, migrator), /Schon auf PostgreSQL: helfer, ic/);
    await assert.rejects(copySqliteToPg(live, shadow), /verweigert/);

    // The apps write on PostgreSQL.
    await shadow.query("UPDATE spielbetrieb.players SET name = 'nach Umstellung' WHERE id = 3");
    await shadow.query("INSERT INTO helferpunkte.einstellungen (schluessel, wert) VALUES ('neu', 'ja')");

    // Rollback refuses while an app login is connected.
    const password = randomBytes(12).toString("hex");
    await admin.query(`ALTER ROLE tcw_admin PASSWORD '${password}'`);
    const app = await connectAs("tcw_admin", { name: "tcw_admin", password });
    try {
      await assert.rejects(rollbackToSqlite(live, shadow, migrator), /Apps sind noch verbunden \(tcw_admin\)/);
    } finally {
      await app.end();
      await admin.query("ALTER ROLE tcw_admin PASSWORD NULL");
    }

    await rollbackToSqlite(live, shadow, migrator);
    assert.deepEqual(await switchedSources(migrator), []);
    assert.equal((live.ic.prepare("SELECT name FROM players WHERE id = 3").get() as { name: string }).name, "nach Umstellung");
    assert.equal((live.helfer.prepare("SELECT wert FROM einstellungen WHERE schluessel = 'neu'").get() as { wert: string }).wert, "ja");
    openDatabase({ filePath: icFile, readonly: true }).close();
    await assert.rejects(rollbackToSqlite(live, shadow, migrator), /helfer, ic: SQLite-Datei ohne moved_to_postgres/);
  } finally {
    live.ic.close();
    live.helfer.close();
    await shadow.end();
    await migrator.end();
    await client.query("DELETE FROM core.cutover");
  }
});

test("half-finished switch and rollback: the next run finishes, nothing is overwritten", async () => {
  const icFile = join(tmp, "half-ic.sqlite");
  const live = { ic: openDatabase({ filePath: icFile }) };
  fillSynthetic(live.ic, "teams", 3);
  const shadow = await connectAs("tcw_shadow");
  const migrator = await connectAs("tcw_migrator");
  try {
    // Switch fails at the PostgreSQL marker (wrong login): file marked, core.cutover empty.
    await assert.rejects(switchToPostgres(live, shadow, shadow), /permission denied/);
    assert.deepEqual(await switchedSources(migrator), []);
    // The nightly copy still refuses: the file says the data lives in PostgreSQL.
    await assert.rejects(copySqliteToPg(live, shadow), /ist als umgezogen markiert/);
    await shadow.query("UPDATE spielbetrieb.teams SET liga = 'nach Umstellung' WHERE id = 1");
    await assert.rejects(switchToPostgres(live, shadow, migrator), /Prüfung fehlgeschlagen: spielbetrieb\.teams/);
    await shadow.query("UPDATE spielbetrieb.teams SET liga = $1 WHERE id = 1", [(live.ic.prepare("SELECT liga FROM teams WHERE id = 1").get() as { liga: string }).liga]);
    // Re-run: verifies and sets the marker, without copying again.
    await switchToPostgres(live, shadow, migrator);
    assert.deepEqual(await switchedSources(migrator), ["ic"]);
    assert.equal((live.ic.prepare("SELECT count(*) AS n FROM moved_to_postgres").get() as { n: number }).n, 1);

    // Rollback fails at clearing the marker: data copied back, but both markers still set, so
    // no app opens the file (and the writers on PostgreSQL would still be allowed, consistently).
    await shadow.query("UPDATE spielbetrieb.teams SET liga = 'auf PostgreSQL' WHERE id = 2");
    await assert.rejects(rollbackToSqlite(live, shadow, shadow), /permission denied/);
    assert.deepEqual(await switchedSources(migrator), ["ic"]);
    assert.throws(() => openDatabase({ filePath: icFile, readonly: true }), /umgezogen/);
    // The repeat finishes it: copies again, then clears core.cutover, then the file marker.
    await rollbackToSqlite(live, shadow, migrator);
    assert.equal((live.ic.prepare("SELECT liga FROM teams WHERE id = 2").get() as { liga: string }).liga, "auf PostgreSQL");
    assert.deepEqual(await switchedSources(migrator), []);
    openDatabase({ filePath: icFile, readonly: true }).close();
  } finally {
    live.ic.close();
    await shadow.end();
    await migrator.end();
    await client.query("DELETE FROM core.cutover");
  }
});

test("a half-finished switch can be backed out by rollback", async () => {
  const live = { ic: openDatabase({ filePath: join(tmp, "zurueck-ic.sqlite") }) };
  fillSynthetic(live.ic, "teams", 2);
  const shadow = await connectAs("tcw_shadow");
  const migrator = await connectAs("tcw_migrator");
  try {
    await assert.rejects(switchToPostgres(live, shadow, shadow), /permission denied/);
    await rollbackToSqlite(live, shadow, migrator);
    assert.deepEqual(await switchedSources(migrator), []);
    assert.equal(live.ic.prepare("SELECT 1 FROM sqlite_master WHERE name = 'moved_to_postgres'").get(), undefined);
    await copySqliteToPg(live, shadow); // the nightly copy works again
  } finally {
    live.ic.close();
    await shadow.end();
    await migrator.end();
  }
});

test("rollback refuses a file that was never switched and changes nothing", async () => {
  const wrong = openDatabase({ filePath: join(tmp, "falsch-ic.sqlite") });
  fillSynthetic(wrong, "teams", 1);
  const migrator = await connectAs("tcw_migrator");
  const shadow = await connectAs("tcw_shadow");
  try {
    await migrator.query("INSERT INTO core.cutover (source) VALUES ('ic')");
    await assert.rejects(rollbackToSqlite({ ic: wrong }, shadow, migrator), /ohne moved_to_postgres – nicht umgestellt oder falscher Pfad/);
    assert.equal((wrong.prepare("SELECT count(*) AS n FROM teams").get() as { n: number }).n, 1);
    assert.deepEqual(await switchedSources(migrator), ["ic"]);
  } finally {
    wrong.close();
    await shadow.end();
    await migrator.end();
    await client.query("DELETE FROM core.cutover");
  }
});
