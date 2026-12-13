import assert from "node:assert/strict";
import { test } from "node:test";
import { waidcupPersonKey } from "@tcw/shared";
import type { TcwDb } from "../db/kysely.js";
import { openTestDb } from "../db/test-db.js";
import { setWaidcupCheckin } from "./waidcup-checkin-service.js";
import { setWaidcupPayment } from "./waidcup-payments-service.js";
import { getWaidcupDesk } from "./waidcup-desk-service.js";

const TID = 555001;
const DAY = "2026-07-24";

interface SeedMatch {
  key: string;
  date?: string;
  time?: string;
  p1?: string;
  p2?: string;
  mixed?: [string, string];
}

async function seed(db: TcwDb, matches: SeedMatch[]): Promise<void> {
  await db
    .insertInto("tournament_events")
    .values(["MS", "DM"].map((discipline, index) => ({
      tournament_id: TID, event_id: index + 1, tournament_name: "Waidcup", event_name: discipline,
      discipline, source_descr: null, sort_order: index, updated_at: "x",
    })))
    .execute();
  await db
    .insertInto("tournament_matches")
    .values(
      matches.map((m) => ({
        tournament_id: TID,
        event_id: m.mixed ? 2 : 1,
        match_key: m.key,
        tournament_name: "Waidcup",
        event_name: m.mixed ? "DM" : "MS",
        mode: "Draw",
        pool_name: "",
        round_name: "",
        scheduled_date: m.date ?? DAY,
        scheduled_time: m.time ?? "10:00",
        court: "Platz 1",
        player1_name: m.p1 ?? "A",
        player1_name_2: m.mixed?.[0] ?? "",
        player2_name: m.p2 ?? "B",
        player2_name_2: m.mixed?.[1] ?? "",
        result: "",
        status: "open",
        winner_side: 0,
        sort_order: 0,
        updated_at: "x",
      })),
    )
    .execute();
}

test("getWaidcupDesk: führt turnierweite Kosten/Status mit tagesbezogener Anwesenheit zusammen", async () => {
  const { db, close } = await openTestDb();
  try {
    await seed(db, [
      // spielt heute
      { key: "m1", date: DAY, time: "09:00", p1: "Weiss Xenia (R5)", p2: "Roth Anna (R6)" },
      // spielt erst morgen
      { key: "m2", date: "2026-07-25", time: "11:00", p1: "Berg Tom (R4)", p2: "See Jan (R4)" },
    ]);
    await setWaidcupCheckin(db, TID, waidcupPersonKey("Weiss Xenia (R5)"), DAY, true, "2026-07-24T08:00:00Z");
    await setWaidcupPayment(db, TID, waidcupPersonKey("Berg Tom (R4)"), "paid", "2026-07-20T08:00:00Z");

    const desk = await getWaidcupDesk(db, TID, DAY);
    const xenia = desk.persons.find((p) => p.name === "Weiss Xenia")!;
    const tom = desk.persons.find((p) => p.name === "Berg Tom")!;

    // Xenia: spielt heute, eingecheckt, noch offen (Einzel CHF 60).
    assert.equal(xenia.playsToday, true);
    assert.equal(xenia.todayMatchTime, "09:00");
    assert.equal(xenia.todayMatchCourt, "Platz 1");
    assert.equal(xenia.present, true);
    assert.equal(xenia.status, "open");
    assert.equal(xenia.cost, 60);
    // Tom: bezahlt, spielt heute nicht → keine Anwesenheit heute.
    assert.equal(tom.playsToday, false);
    assert.equal(tom.present, false);
    assert.equal(tom.status, "paid");

    // Turnierweite Totals: 3 offene à 60 (Xenia, Roth, See) + Tom bezahlt.
    assert.equal(desk.totalPaid, 60);
    assert.equal(desk.totalOpen, 180);
    assert.equal(desk.day, DAY);
  } finally {
    await close();
  }
});

test("Mixed kostet einzeln CHF 25 und zusätzlich zum Einzel CHF 15", async (t) => {
  const { db, close } = await openTestDb();
  t.after(close);
  await seed(db, [
    { key: "single", p1: "See Jan (R4)", p2: "Berg Tom (R5)" },
    { key: "mixed", p1: "Jan See", p2: "Berg Tom", mixed: ["Weiss Xenia", "Roth Anna"] },
  ]);
  const desk = await getWaidcupDesk(db, TID, DAY);
  assert.deepEqual(desk.persons.map((p) => p.cost).sort((a, b) => a - b), [25, 25, 75, 75]);
  assert.equal(desk.totalOpen, 200);
  await setWaidcupPayment(db, TID, waidcupPersonKey("See Jan"), "paid", DAY);
  await setWaidcupPayment(db, TID, waidcupPersonKey("Roth Anna"), "cancelled", DAY);
  const { totalPaid, totalCancelled, totalOpen } = await getWaidcupDesk(db, TID, DAY);
  assert.deepEqual([totalPaid, totalCancelled, totalOpen], [75, 25, 100]);
});
