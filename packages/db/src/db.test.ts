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
import { copySqliteToPg, migrate, TABLES, verifySqliteVsPg, type Sources } from "./index.js";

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
