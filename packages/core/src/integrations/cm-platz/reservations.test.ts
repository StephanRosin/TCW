import assert from "node:assert/strict";
import { test } from "node:test";
import type { TournamentBracket } from "@tcw/shared";
import type { TcwDb } from "../../db/kysely.js";
import { openTestDb } from "../../db/test-db.js";
import { lockTournament } from "../../services/tournament-store.js";
import { applyReservations, mapCourtRequestToReservation, type CourtRequestRow } from "./reservations.js";

const CM = 158133;

function row(overrides: Partial<CourtRequestRow>): CourtRequestRow {
  return {
    tournament_id: CM,
    event_id: 829486,
    match_id: "4491546",
    req_datetime: "2026-08-14T09:00",
    court_nb: 1,
    ...overrides,
  };
}

test("mapCourtRequestToReservation: Round-robin-Match → rr-Key", () => {
  const reservation = mapCourtRequestToReservation(row({ match_id: "4491546" }));
  assert.deepEqual(reservation, {
    tournamentId: CM,
    eventId: 829486,
    matchKey: "rr:829486:4491546",
    isDraw: false,
    level: -1,
    position: -1,
    date: "2026-08-14",
    time: "09:00",
    court: "Platz 1",
  });
});

test("mapCourtRequestToReservation: Tableau-Match 'L_P' → draw-Key mit level/position", () => {
  const reservation = mapCourtRequestToReservation(row({ match_id: "2_3", court_nb: 5 }));
  assert.equal(reservation?.matchKey, "draw:829486:2:3");
  assert.equal(reservation?.isDraw, true);
  assert.equal(reservation?.level, 2);
  assert.equal(reservation?.position, 3);
  assert.equal(reservation?.court, "Platz 5");
});

test("mapCourtRequestToReservation: ohne Termin → null", () => {
  assert.equal(mapCourtRequestToReservation(row({ req_datetime: null })), null);
  assert.equal(mapCourtRequestToReservation(row({ req_datetime: "" })), null);
});

test("mapCourtRequestToReservation: ohne Platznummer → leerer Platz", () => {
  assert.equal(mapCourtRequestToReservation(row({ court_nb: null }))?.court, "");
});

async function insertMatch(database: TcwDb, matchKey: string, status: string): Promise<void> {
  await database
    .insertInto("tournament_matches")
    .values({
      tournament_id: CM, event_id: 829486, match_key: matchKey, tournament_name: "CM", event_name: "HE", mode: "Draw",
      player1_name: "A", player2_name: "B", status, updated_at: "2026-08-01T00:00",
    })
    .execute();
}

async function readMatch(database: TcwDb, matchKey: string): Promise<{ date: string | null; time: string | null; court: string | null }> {
  return await database
    .selectFrom("tournament_matches")
    .select(["scheduled_date as date", "scheduled_time as time", "court"])
    .where("tournament_id", "=", CM)
    .where("event_id", "=", 829486)
    .where("match_key", "=", matchKey)
    .executeTakeFirstOrThrow();
}

test("applyReservations: offenes rr-Match bekommt Datum/Zeit/Platz", async () => {
  const { db: database, close } = await openTestDb();
  try {
    await insertMatch(database, "rr:829486:4491546", "open");
    const reservation = mapCourtRequestToReservation(row({}))!;

    const result = await applyReservations(database, [reservation]);

    assert.equal(result.matchesUpdated, 1);
    assert.deepEqual(await readMatch(database, "rr:829486:4491546"), {
      date: "2026-08-14",
      time: "09:00",
      court: "Platz 1",
    });
  } finally {
    await close();
  }
});

test("applyReservations: gespieltes Match bleibt unberührt (nur status='open')", async () => {
  const { db: database, close } = await openTestDb();
  try {
    await insertMatch(database, "rr:829486:4491546", "played");
    const reservation = mapCourtRequestToReservation(row({}))!;

    const result = await applyReservations(database, [reservation]);

    assert.equal(result.matchesUpdated, 0);
    assert.deepEqual(await readMatch(database, "rr:829486:4491546"), { date: null, time: null, court: null });
  } finally {
    await close();
  }
});

test("applyReservations: Tableau-Knoten (rounds[len-1-level].matches[position]) wird gesetzt", async () => {
  const { db: database, close } = await openTestDb();
  try {
    await insertMatch(database, "draw:829486:1:0", "open");
    // 3 Runden (Halbfinale/Final/Sieger-Struktur): level 1 → roundIndex = 3-1-1 = 1.
    const bracket: TournamentBracket = {
      championNames: [],
      rounds: [
        { roundName: "Viertelfinal", matches: [] },
        {
          roundName: "Halbfinal",
          matches: [
            { side1Names: ["A"], side2Names: ["B"], result: "", winnerSide: 0 },
            { side1Names: ["C"], side2Names: ["D"], result: "6:0 6:0", winnerSide: 1 },
          ],
        },
        { roundName: "Final", matches: [] },
      ],
    };
    await database
      .insertInto("tournament_event_extras")
      .values({ tournament_id: CM, event_id: 829486, pools_json: "[]", bracket_json: JSON.stringify(bracket) })
      .execute();

    const openNode = mapCourtRequestToReservation(row({ match_id: "1_0" }))!;
    const playedNode = mapCourtRequestToReservation(row({ match_id: "1_1", req_datetime: "2026-08-15T14:00" }))!;

    const result = await applyReservations(database, [openNode, playedNode]);

    assert.equal(result.bracketNodesUpdated, 1); // nur der offene Knoten
    const { bracket_json } = await database
      .selectFrom("tournament_event_extras")
      .select("bracket_json")
      .where("tournament_id", "=", CM)
      .where("event_id", "=", 829486)
      .executeTakeFirstOrThrow();
    const stored = JSON.parse(bracket_json!) as TournamentBracket;
    assert.equal(stored.rounds[1]!.matches[0]!.scheduledDate, "2026-08-14");
    assert.equal(stored.rounds[1]!.matches[0]!.scheduledTime, "09:00");
    assert.equal(stored.rounds[1]!.matches[0]!.court, "Platz 1");
    // gespielter Knoten unverändert (kein Termin gesetzt)
    assert.equal(stored.rounds[1]!.matches[1]!.scheduledDate, undefined);
  } finally {
    await close();
  }
});

test("applyReservations: wartet auf die Turniersperre des Imports (PostgreSQL)", { skip: !process.env.TCW_TEST_PG_URL }, async () => {
  const { db: database, close } = await openTestDb();
  let release = (): void => undefined;
  try {
    await insertMatch(database, "rr:829486:4491546", "open");
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    // Stands in for a running import of the same tournament.
    const importer = database.transaction().execute(async (trx) => {
      await lockTournament(trx, CM);
      locked();
      await held;
    });
    await Promise.race([isLocked, importer]); // a failing lockTournament rejects instead of hanging
    let done = false;
    const apply = applyReservations(database, [mapCourtRequestToReservation(row({}))!]).then((result) => {
      done = true;
      return result;
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(done, false, "applyReservations darf nicht neben dem Import schreiben");
    release();
    await importer;
    assert.equal((await apply).matchesUpdated, 1);
  } finally {
    release(); // a failed assertion must not leave the importer holding its connection
    await close();
  }
});
