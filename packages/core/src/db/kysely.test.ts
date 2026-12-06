import assert from "node:assert/strict";
import { test } from "node:test";
import Database from "better-sqlite3";
import { sql } from "kysely";
import { assertSwitchedToPostgres, databaseHealth, sqliteKysely } from "./kysely.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MOVED_TO_POSTGRES, openDatabase } from "./connection.js";
import { openTestDb } from "./test-db.js";
import type { TcwSchema } from "./types.js";

test("databaseHealth: nennt das Backend und meldet eine tote Verbindung", async () => {
  const { db, close } = await openTestDb();
  try {
    assert.deepEqual(await databaseHealth(db), { database: process.env.TCW_TEST_PG_URL ? "postgres" : "sqlite" });
    if (process.env.TCW_TEST_PG_URL) {
      // The PostgreSQL tests run as the admin app's login, so a missing grant fails here, not live.
      const { rows } = await sql<{ u: string }>`select current_user as u`.execute(db);
      assert.equal(rows[0]?.u, "tcw_admin");
    }
  } finally {
    await close();
  }
  const raw = new Database(":memory:");
  const lost = sqliteKysely<TcwSchema>(raw);
  raw.close();
  const health = await databaseHealth(lost);
  assert.equal(health.database, "sqlite");
  assert.match(health.error ?? "", /not open/);
});

test("assertSwitchedToPostgres: Schreiber auf PostgreSQL erst nach der Umstellung", async () => {
  const { db, close } = await openTestDb();
  try {
    if (process.env.TCW_TEST_PG_URL) {
      // Fresh database: no source marked, so a writer must refuse it.
      await assert.rejects(assertSwitchedToPostgres(db, "ic"), /nicht als umgestellt markiert/);
    } else {
      await assertSwitchedToPostgres(db, "ic");
    }
  } finally {
    await close();
  }
});

test("openDatabase verweigert eine auf PostgreSQL umgezogene Datei", () => {
  const dir = mkdtempSync(join(tmpdir(), "tcw-moved-"));
  try {
    const file = join(dir, "ic_teams.sqlite");
    const frozen = new Database(file);
    frozen.exec(`CREATE TABLE ${MOVED_TO_POSTGRES} (x INTEGER)`);
    frozen.close();
    assert.throws(() => openDatabase({ filePath: file }), /umgezogen/);
    assert.throws(() => openDatabase({ filePath: file, readonly: true }), /umgezogen/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
