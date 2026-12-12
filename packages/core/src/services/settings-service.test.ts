import assert from "node:assert/strict";
import { test } from "node:test";
import { openPgKysely, type TcwDb } from "../db/kysely.js";
import { openTestDb } from "../db/test-db.js";
import type { TcwSchema } from "../db/types.js";
import { getSiteSettings, updateSiteSettings } from "./settings-service.js";

test("getSiteSettings: keine Zeilen → Standardwerte, tote Verbindung → Fehler statt versteckter Reiter", async () => {
  const { db, close } = await openTestDb();
  try {
    assert.deepEqual(await getSiteSettings(db), { showTraining: false, showMatches: false, showWaidcupLink: true, showCmLink: true });
  } finally {
    await close();
  }
  // Nobody listens on port 1: the database is gone, which must not turn into "all tabs hidden".
  const lost: TcwDb = openPgKysely<TcwSchema>({ connectionString: "postgres://x@127.0.0.1:1/x", searchPath: ["spielbetrieb"], max: 1 });
  try {
    await assert.rejects(getSiteSettings(lost), /ECONNREFUSED/);
  } finally {
    await lost.destroy();
  }
});

test("updateSiteSettings: schreibt nur Wahrheitswerte, lässt den Rest stehen", async () => {
  const { db, close } = await openTestDb();
  try {
    const saved = await updateSiteSettings(db, { showCmLink: false, showWaidcupLink: "nein", showTraining: true });
    assert.deepEqual(saved, { showTraining: true, showMatches: false, showWaidcupLink: true, showCmLink: false });
  } finally {
    await close();
  }
});
