import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { openTestDb } from "../db/test-db.js";
import { getMatches } from "./matches-service.js";

test("Interclub: Rahmentermine der Kadersaison sind vor dem ersten ClubResult verfügbar", async () => {
  const { db, close } = await openTestDb();
  try {
    const key = "interclub_calendar_2027";
    const value = await readFile(new URL("../../../../data/seeds/interclub-2027.json", import.meta.url), "utf8");
    await db.insertInto("settings").values({ key, value }).execute();
    const { calendar, year } = await getMatches(db);
    assert.equal(year, "");
    assert.equal(calendar?.year, 2027);
    assert.equal(calendar.leagues.length, 6);
    const [standard, lower] = calendar.leagues;
    assert.equal(standard?.phases[0]?.dates.length, 3);
    assert.equal(lower?.phases[0]?.dates.length, 5);
    assert.equal(lower?.phases[1]?.dates[4]?.date, "2027-06-19");
    assert.equal(standard?.phases[1]?.dates[3]?.end, "2027-05-30");
    assert.equal(standard?.phases[3]?.dates[3]?.end, "2027-07-04");

    await db.updateTable("settings").set({ value: value.replace("2027-05-01", "2027-02-29") }).where("key", "=", key).execute();
    await assert.rejects(getMatches(db), /Ungültige Interclub-Spieldaten/);
    await db.updateTable("season").set({ is_current: false }).execute();
    await db.insertInto("season").values({ year: 2028, is_current: true }).execute();
    assert.equal((await getMatches(db)).calendar, undefined);
  } finally {
    await close();
  }
});
