import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../config.js";
import { openTestDb } from "../db/test-db.js";
import { SwisstennisClient } from "../integrations/swisstennis/raw-client.js";
import { refreshOrderOfPlay } from "./order-of-play-refresh.js";
import { createTournamentService } from "./tournament-service.js";
import { isTournamentSettled } from "./tournament-settled.js";
import { readTournamentConfigs } from "./tournament-store.js";

function draw(played: boolean) {
  return {
    grid: { columns: 2 },
    results: [
      { position: { column: 1, row: 1 }, name1: played ? "Anna Muster" : "Bea Test" },
      { position: { column: 1, row: 2 }, name1: played ? "Clara Test" : "Dana Muster" },
      { position: { column: 2, row: 1 }, name1: played ? "Anna Muster" : "", score: played ? "6:3 6:2" : "" },
    ],
  };
}

test("Fehlender Spieltag erhält offene Partien und verhindert den nächsten Import nicht", async (t) => {
  const { db, close } = await openTestDb();
  t.after(close);
  const now = new Date("2027-07-17T12:00Z");
  let outage = false;
  t.mock.method(SwisstennisClient.prototype, "fetchTournamentData", async (url: string) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith("/info")) {
      return { name: "Test", startTime: "7/16/2027", endTime: "7/18/2027",
        categories: [{ eventId: 10, competition: "MS A" }, { eventId: 11, competition: "MS B" }] };
    }
    if (pathname.endsWith("/category-info")) return { players: [] };
    if (pathname.endsWith("/draw")) return draw(searchParams.get("eventId") === "10");
    if (url.includes("18.07.2027") && outage) throw new Error("Timeout");
    if (url.includes("17.07.2027")) return { courts: [] };
    const played = url.includes("16.07.2027");
    const match = { hour: "10:00", players: [played ? "Anna Muster" : "Bea Test"], opponents: [played ? "Clara Test" : "Dana Muster"] };
    return { courts: [{ name: "Platz 1", matches: [match] }] };
  });

  await db.insertInto("tournaments").values({ name: "Test", swisstennis_tournament_id: 177, active: 1 }).execute();
  const [tournament] = await readTournamentConfigs(db, true);
  assert.ok(tournament);
  const config = loadConfig();
  const service = createTournamentService(config, db);
  const run = () => service.refreshAllActive({ resolvePlayerUrls: false });
  const matches = () => db.selectFrom("tournament_matches").selectAll().orderBy("scheduled_date").execute();
  const lastError = async () => (await db.selectFrom("tournaments").select("last_error").executeTakeFirstOrThrow()).last_error;

  assert.equal((await run())[0]?.matches, 2);
  const initial = await matches();
  outage = true;
  assert.deepEqual(await run(), []);
  assert.match(await lastError() ?? "", /2027-07-18.*Timeout/);
  await assert.rejects(refreshOrderOfPlay(config, db, tournament, now), /2027-07-18/);
  assert.deepEqual(await matches(), initial);
  assert.equal(await isTournamentSettled(db, 177, now), false);
  outage = false;
  assert.equal((await run())[0]?.matches, 2);
  assert.equal((await lastError()) ?? "", "");
});
