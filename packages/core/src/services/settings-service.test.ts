import assert from "node:assert/strict";
import { test } from "node:test";
import Database from "better-sqlite3";
import { sqliteKysely, type TcwDb } from "../db/kysely.js";
import type { TcwSchema } from "../db/types.js";
import { getSiteSettings } from "./settings-service.js";

test("getSiteSettings: fehlende Tabelle → Standardwerte, verlorene Verbindung → Fehler statt versteckter Reiter", async () => {
  const empty: TcwDb = sqliteKysely<TcwSchema>(new Database(":memory:"));
  assert.deepEqual(await getSiteSettings(empty), { showTraining: false, showMatches: false });
  await empty.destroy();

  // Connection gone underneath the handle (database restart): must not turn into "all tabs hidden".
  const raw = new Database(":memory:");
  const lost: TcwDb = sqliteKysely<TcwSchema>(raw);
  raw.close();
  await assert.rejects(getSiteSettings(lost), /not open/);
});
