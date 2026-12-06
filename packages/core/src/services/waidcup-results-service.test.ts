import assert from "node:assert/strict";
import { test } from "node:test";
import type { TcwDb } from "../db/kysely.js";
import { openTestDb } from "../db/test-db.js";
import { getWaidcupResults } from "./waidcup-results-service.js";

const TID = 444001;

async function addEvent(db: TcwDb, eventId: number, name: string, discipline: string): Promise<void> {
  await db
    .insertInto("tournament_events")
    .values({ tournament_id: TID, event_id: eventId, tournament_name: "Waidcup", event_name: name, discipline, source_descr: null, sort_order: eventId, updated_at: "x" })
    .execute();
}

async function addMatch(db: TcwDb, eventId: number, key: string, status: "open" | "played"): Promise<void> {
  await db
    .insertInto("tournament_matches")
    .values({
      tournament_id: TID, event_id: eventId, match_key: key, tournament_name: "Waidcup", event_name: "E", mode: "Draw",
      pool_name: "", round_name: "Final", scheduled_date: "2026-07-25", scheduled_time: "10:00", court: "Platz 1",
      player1_name: "A", player1_name_2: "", player2_name: "B", player2_name_2: "",
      result: "6:0 6:0", status, winner_side: 1, sort_order: 0, updated_at: "x",
    })
    .execute();
}

async function addExtras(db: TcwDb, eventId: number, bracket: unknown, pools: unknown): Promise<void> {
  await db
    .insertInto("tournament_event_extras")
    .values({ tournament_id: TID, event_id: eventId, bracket_json: bracket ? JSON.stringify(bracket) : null, pools_json: JSON.stringify(pools ?? []) })
    .execute();
}

const DRAW = {
  rounds: [
    {
      roundName: "Final",
      matches: [
        { side1Names: ["Sieger Sam (R2)"], side2Names: ["Zweiter Zoe (R3)"], result: "6:2 6:1", winnerSide: 1 },
      ],
    },
  ],
  championNames: ["Sieger Sam (R2)"],
};

const POOL = [
  {
    poolName: "Mixed",
    rows: [
      { rank: 2, names: ["Zweite Zoe", "Zweiter Zack"], matches: 3, victories: 2, sets: "", games: "" },
      { rank: 1, names: ["Erste Emma", "Erster Emil"], matches: 3, victories: 3, sets: "", games: "" },
    ],
  },
];

test("getWaidcupResults: Tableau liefert Sieger und unterlegenen Finalisten", async () => {
  const { db, close } = await openTestDb();
  try {
    await addEvent(db, 1, "MS A R1/R5", "MS");
    await addMatch(db, 1, "m1", "played");
    await addExtras(db, 1, DRAW, []);

    const results = await getWaidcupResults(db, TID);
    assert.equal(results.finished, true);
    assert.equal(results.events.length, 1);
    const e = results.events[0]!;
    assert.deepEqual(e.winnerNames, ["Sieger Sam (R2)"]);
    assert.deepEqual(e.runnerUpNames, ["Zweiter Zoe (R3)"]);
    assert.equal(e.discipline, "MS");
  } finally {
    await close();
  }
});

test("getWaidcupResults: Finalist ist die andere Seite, auch wenn Seite 2 gewinnt", async () => {
  const { db, close } = await openTestDb();
  try {
    await addEvent(db, 1, "WS A R5/R9", "WS");
    await addMatch(db, 1, "m1", "played");
    await addExtras(
      db,
      1,
      {
        rounds: [
          {
            roundName: "Final",
            matches: [
              { side1Names: ["Verlor Vera"], side2Names: ["Gewann Gina"], result: "3:6 2:6", winnerSide: 2 },
            ],
          },
        ],
        championNames: ["Gewann Gina"],
      },
      [],
    );

    const e = (await getWaidcupResults(db, TID)).events[0]!;
    assert.deepEqual(e.winnerNames, ["Gewann Gina"]);
    assert.deepEqual(e.runnerUpNames, ["Verlor Vera"]);
  } finally {
    await close();
  }
});

test("getWaidcupResults: Round-robin liefert Rang 1 und Rang 2 (Reihenfolge egal)", async () => {
  const { db, close } = await openTestDb();
  try {
    await addEvent(db, 1, "DM A R1/R5", "DM");
    await addMatch(db, 1, "m1", "played");
    await addExtras(db, 1, null, POOL);

    const e = (await getWaidcupResults(db, TID)).events[0]!;
    assert.deepEqual(e.winnerNames, ["Erste Emma", "Erster Emil"]);
    assert.deepEqual(e.runnerUpNames, ["Zweite Zoe", "Zweiter Zack"]);
  } finally {
    await close();
  }
});

test("getWaidcupResults: solange eine Partie offen ist, gilt das Turnier nicht als beendet", async () => {
  const { db, close } = await openTestDb();
  try {
    await addEvent(db, 1, "MS A R1/R5", "MS");
    await addMatch(db, 1, "m1", "played");
    await addMatch(db, 1, "m2", "open");
    await addExtras(db, 1, DRAW, []);

    assert.deepEqual(await getWaidcupResults(db, TID), { finished: false, events: [] });
  } finally {
    await close();
  }
});

test("getWaidcupResults: ohne Partien (noch nicht ausgelost) keine Übersicht", async () => {
  const { db, close } = await openTestDb();
  try {
    assert.deepEqual(await getWaidcupResults(db, TID), { finished: false, events: [] });
  } finally {
    await close();
  }
});

test("getWaidcupResults: Konkurrenz ohne ermittelten Sieger fällt weg", async () => {
  const { db, close } = await openTestDb();
  try {
    await addEvent(db, 1, "MS A R1/R5", "MS");
    await addMatch(db, 1, "m1", "played");
    await addExtras(db, 1, DRAW, []);
    // Zweite Konkurrenz: Tableau ohne Sieger (abgebrochen)
    await addEvent(db, 2, "MS B", "MS");
    await addExtras(db, 2, { rounds: [], championNames: [] }, []);

    const results = await getWaidcupResults(db, TID);
    assert.deepEqual(results.events.map((e) => e.eventName), ["MS A R1/R5"]);
  } finally {
    await close();
  }
});
