import assert from "node:assert/strict";
import { test } from "node:test";
import type { TcwDb } from "../db/kysely.js";
import { openTestDb } from "../db/test-db.js";
import { isTournamentSettled } from "./tournament-settled.js";

const TID = 158138;
const NOW = new Date(2026, 7, 3); // 03.08.2026

async function seed(db: TcwDb, matches: Array<{ date: string; status: "open" | "played" }>): Promise<void> {
  await db
    .insertInto("tournament_matches")
    .values(
      matches.map((m, index) => ({
        tournament_id: TID, event_id: 1, match_key: `m${index}`, tournament_name: "T", event_name: "MS A",
        mode: "Draw", pool_name: "", round_name: "", scheduled_date: m.date, scheduled_time: "10:00",
        court: "Platz 1", player1_name: "A", player1_name_2: "", player2_name: "B", player2_name_2: "",
        result: "", status: m.status, winner_side: 0, sort_order: 0, updated_at: "x",
      })),
    )
    .execute();
}

test("durchgespieltes Turnier gilt ab dem Tag nach der letzten Partie als abgeschlossen", async () => {
  const { db, close } = await openTestDb();
  try {
    await seed(db, [
      { date: "2026-07-18", status: "played" },
      { date: "2026-07-25", status: "played" },
    ]);
    assert.equal(await isTournamentSettled(db, TID, NOW), true); // 03.08., lange vorbei
    // Schon am Folgetag der letzten Partie – keine Wartezeit.
    assert.equal(await isTournamentSettled(db, TID, new Date(2026, 6, 26)), true);
  } finally {
    await close();
  }
});

test("am Spieltag selbst wird weiter importiert (Ergebnisse laufen nach)", async () => {
  const { db, close } = await openTestDb();
  try {
    await seed(db, [{ date: "2026-07-25", status: "played" }]);
    assert.equal(await isTournamentSettled(db, TID, new Date(2026, 6, 25, 23, 30)), false);
  } finally {
    await close();
  }
});

test("offene Partien verhindern den Abschluss, auch bei altem Datum", async () => {
  const { db, close } = await openTestDb();
  try {
    await seed(db, [
      { date: "2026-07-01", status: "played" },
      { date: "2026-07-02", status: "open" },
    ]);
    assert.equal(await isTournamentSettled(db, TID, NOW), false);
  } finally {
    await close();
  }
});

test("neu aufgeschaltetes Turnier ohne Partien wird importiert", async () => {
  const { db, close } = await openTestDb();
  try {
    assert.equal(await isTournamentSettled(db, TID, NOW), false);
  } finally {
    await close();
  }
});

test("gespielte Partien ganz ohne Termin gelten nicht als abgeschlossen", async () => {
  const { db, close } = await openTestDb();
  try {
    await seed(db, [{ date: "", status: "played" }]);
    assert.equal(await isTournamentSettled(db, TID, NOW), false);
  } finally {
    await close();
  }
});

test("andere Turniere beeinflussen das Ergebnis nicht", async () => {
  const { db, close } = await openTestDb();
  try {
    await seed(db, [{ date: "2026-07-25", status: "played" }]);
    // Fremdes Turnier mit offener Partie darf hier nichts ändern.
    await db
      .insertInto("tournament_matches")
      .values({
        tournament_id: 999, event_id: 1, match_key: "x", tournament_name: "Anderes", event_name: "MS",
        mode: "Draw", pool_name: "", round_name: "", scheduled_date: "2026-08-19", scheduled_time: "10:00",
        court: "", player1_name: "A", player2_name: "B", result: "", status: "open", winner_side: 0,
        sort_order: 0, updated_at: "x",
      })
      .execute();
    assert.equal(await isTournamentSettled(db, TID, NOW), true);
  } finally {
    await close();
  }
});
