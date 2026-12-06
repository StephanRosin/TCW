import assert from "node:assert/strict";
import { test } from "node:test";
import { sql } from "kysely";
import { assertSwitchedToPostgres, databaseHealth, openPgKysely, openTcwDb } from "./kysely.js";
import { openTestDb } from "./test-db.js";
import type { TcwSchema } from "./types.js";

test("databaseHealth: nennt das Backend und meldet eine tote Verbindung", async () => {
  const { db, close } = await openTestDb();
  try {
    assert.deepEqual(await databaseHealth(db), { database: "postgres" });
    // The tests run as the admin app's login, so a missing grant fails here, not live.
    const { rows } = await sql<{ u: string }>`select current_user as u`.execute(db);
    assert.equal(rows[0]?.u, "tcw_admin");
  } finally {
    await close();
  }
  const lost = openPgKysely<TcwSchema>({ connectionString: "postgres://x@127.0.0.1:1/x", searchPath: ["spielbetrieb"], max: 1 });
  try {
    const health = await databaseHealth(lost);
    assert.equal(health.database, "postgres");
    assert.match(health.error ?? "", /ECONNREFUSED/);
  } finally {
    await lost.destroy();
  }
});

test("assertSwitchedToPostgres: ein Schreiber verweigert eine Datenbank ohne Umstellungs-Marke", async () => {
  const { db, close } = await openTestDb();
  try {
    // Fresh database: no source marked, so a writer must refuse it.
    await assert.rejects(assertSwitchedToPostgres(db, "ic"), /nicht als umgestellt markiert/);
  } finally {
    await close();
  }
});

test("openTcwDb: ohne DATABASE_URL kein Start (es gibt keine SQLite-Datei mehr als Rückfall)", () => {
  assert.throws(() => openTcwDb(""), /DATABASE_URL fehlt/);
});
