import assert from "node:assert/strict";
import { test } from "node:test";
import { waidcupPersonKey } from "@tcw/shared";
import type { TcwDb } from "../db/kysely.js";
import { openTestDb } from "../db/test-db.js";
import {
  getWaidcupCheckin,
  readPresentPersonKeys,
  setWaidcupCheckin,
} from "./waidcup-checkin-service.js";

const TID = 777001;
const DAY = "2026-07-21";

interface SeedMatch {
  key: string;
  date?: string;
  time?: string;
  p1?: string;
  p1b?: string | null;
  p2?: string;
  p2b?: string | null;
}

async function seed(db: TcwDb, matches: SeedMatch[]): Promise<void> {
  await db
    .insertInto("tournament_matches")
    .values(
      matches.map((m) => ({
        tournament_id: TID,
        event_id: 1,
        match_key: m.key,
        tournament_name: "Waidcup",
        event_name: "MS A",
        mode: "Draw",
        pool_name: "",
        round_name: "",
        scheduled_date: m.date ?? DAY,
        scheduled_time: m.time ?? "10:00",
        court: "Platz 1",
        player1_name: m.p1 ?? "A",
        player1_name_2: m.p1b ?? "",
        player2_name: m.p2 ?? "B",
        player2_name_2: m.p2b ?? "",
        result: "",
        status: "open",
        winner_side: 0,
        sort_order: 0,
        updated_at: "x",
      })),
    )
    .execute();
}

test("getWaidcupCheckin: listet nur heutige Spieler, distinct, früheste Zeit", async () => {
  const { db, close } = await openTestDb();
  try {
    await seed(db, [
      { key: "m1", time: "18:00", p1: "Weiss Xenia (R5)", p2: "Roth Anna (R6)" },
      // gleiche Person früher am Tag → früheste Zeit gewinnt
      { key: "m2", time: "09:00", p1: "Weiss Xenia (R5)", p2: "Kunz Eva (R7)" },
      // anderer Tag → nicht in der Liste
      { key: "m3", date: "2026-07-22", p1: "Berg Tom (R4)", p2: "See Jan (R4)" },
    ]);

    const board = await getWaidcupCheckin(db, TID, DAY);
    const names = board.persons.map((p) => p.name);
    assert.deepEqual(names.sort(), ["Kunz Eva", "Roth Anna", "Weiss Xenia"]);
    assert.equal(board.persons.find((p) => p.name === "Weiss Xenia")?.matchTime, "09:00");
    // Platz des frühesten Matches (m2, 09:00) wird mitgeführt.
    assert.equal(board.persons.find((p) => p.name === "Weiss Xenia")?.matchCourt, "Platz 1");
    assert.equal(board.totalCount, 3);
    assert.equal(board.presentCount, 0);
    assert.ok(!names.includes("Berg Tom")); // Folgetag nicht enthalten
  } finally {
    await close();
  }
});

test("setWaidcupCheckin: an-/abwählen setzt/entfernt die Anwesenheit für den Tag", async () => {
  const { db, close } = await openTestDb();
  try {
    await seed(db, [{ key: "m1", p1: "Weiss Xenia (R5)", p2: "Roth Anna (R6)" }]);
    const key = waidcupPersonKey("Weiss Xenia (R5)");

    await setWaidcupCheckin(db, TID, key, DAY, true, "2026-07-21T09:00:00Z");
    let board = await getWaidcupCheckin(db, TID, DAY);
    assert.equal(board.presentCount, 1);
    assert.equal(board.persons.find((p) => p.personKey === key)?.present, true);
    assert.deepEqual([...(await readPresentPersonKeys(db, TID, DAY))], [key]);

    await setWaidcupCheckin(db, TID, key, DAY, false, "2026-07-21T10:00:00Z");
    board = await getWaidcupCheckin(db, TID, DAY);
    assert.equal(board.presentCount, 0);
    assert.equal((await readPresentPersonKeys(db, TID, DAY)).size, 0);
  } finally {
    await close();
  }
});

test("Check-In ist tagesbezogen: Anwesenheit an einem Tag gilt nicht am anderen", async () => {
  const { db, close } = await openTestDb();
  try {
    await seed(db, [
      { key: "m1", date: DAY, p1: "Weiss Xenia (R5)", p2: "Roth Anna (R6)" },
      { key: "m2", date: "2026-07-22", p1: "Weiss Xenia (R5)", p2: "Kunz Eva (R7)" },
    ]);
    const key = waidcupPersonKey("Weiss Xenia (R5)");
    await setWaidcupCheckin(db, TID, key, DAY, true, "2026-07-21T09:00:00Z");

    assert.equal((await getWaidcupCheckin(db, TID, DAY)).persons.find((p) => p.personKey === key)?.present, true);
    assert.equal((await getWaidcupCheckin(db, TID, "2026-07-22")).persons.find((p) => p.personKey === key)?.present, false);
  } finally {
    await close();
  }
});
