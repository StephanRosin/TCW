import assert from "node:assert/strict";
import { test } from "node:test";
import { playerNameKey, waidcupPersonKey } from "@tcw/shared";
import type { TcwDb } from "../db/kysely.js";
import { openTestDb } from "../db/test-db.js";
import { setWaidcupCheckin } from "./waidcup-checkin-service.js";
import { upsertPlayer } from "./player-registry.js";
import {
  getWaidcupLive,
  getWaidcupMatches,
  getWaidcupOrderOfPlay,
  getWaidcupPlayerUrls,
} from "./waidcup-service.js";

const TID = 999001;
// Fester Bezugszeitpunkt für deterministische Tests: 2026-07-04, 14:30 lokal.
const NOW = new Date(2026, 6, 4, 14, 30, 0);

interface SeedMatch {
  key: string;
  event?: string;
  court?: string;
  date?: string;
  time?: string;
  status?: "open" | "played";
  result?: string;
  p1?: string;
  p2?: string;
  mode?: string;
  round?: string;
}

async function seed(db: TcwDb, matches: SeedMatch[]): Promise<void> {
  await db
    .insertInto("tournament_matches")
    .values(
      matches.map((m) => ({
        tournament_id: TID,
        event_id: 1,
        match_key: m.key,
        tournament_name: "Waidcup (Test)",
        event_name: m.event ?? "MS A",
        mode: m.mode ?? "Draw",
        pool_name: "",
        round_name: m.round ?? "",
        scheduled_date: m.date ?? "",
        scheduled_time: m.time ?? "",
        court: m.court ?? "",
        player1_name: m.p1 ?? "Spieler Eins (R5)",
        player1_name_2: "",
        player2_name: m.p2 ?? "Spieler Zwei (R6)",
        player2_name_2: "",
        result: m.result ?? "",
        status: m.status ?? "open",
        winner_side: 0,
        sort_order: 0,
        updated_at: "x",
      })),
    )
    .execute();
}

test("getWaidcupLive: heute + Startzeit erreicht = live (nach Platz sortiert), Zukunft = upcoming (nach Zeit)", async () => {
  const { db, close } = await openTestDb();
  try {
    await seed(db, [
      { key: "live-p10", date: "2026-07-04", time: "14:00", court: "Platz 10" },
      { key: "live-p2", date: "2026-07-04", time: "13:30", court: "Platz 2" },
      { key: "up-later-today", date: "2026-07-04", time: "16:00", court: "Platz 1" },
      { key: "up-soon-today", date: "2026-07-04", time: "15:00", court: "Platz 3" },
      { key: "up-tomorrow-p1", date: "2026-07-05", time: "09:00", court: "Platz 1" },
      // Platz 7 hat NUR morgen eine Partie – darf nicht in „Als Nächstes"
      { key: "up-tomorrow-only", date: "2026-07-05", time: "09:00", court: "Platz 7" },
      { key: "no-schedule" }, // ohne Termin: weder live noch upcoming
      // Platzhalter ("Sieger aus ..." = leere Namen): darf nirgends erscheinen
      { key: "placeholder", date: "2026-07-05", time: "10:00", court: "Platz 2", p1: "", p2: "" },
    ]);

    const board = await getWaidcupLive(db, TID, NOW);
    // Live: Platz 2 vor Platz 10 (natürliche Sortierung, nicht alphabetisch)
    assert.deepEqual(board.now.map((m) => m.court), ["Platz 2", "Platz 10"]);
    // Upcoming: nur heutige Partien, pro Platz die zeitlich nächste, nach Platz
    // sortiert. Platz 1 hat heute 16:00 (+ morgen 09:00 → verworfen), Platz 7 hat
    // NUR morgen → erscheint gar nicht.
    assert.deepEqual(
      board.upcoming.map((m) => `${m.court} ${m.scheduledDate} ${m.scheduledTime}`),
      ["Platz 1 2026-07-04 16:00", "Platz 3 2026-07-04 15:00"],
    );
  } finally {
    await close();
  }
});

test("getWaidcupLive: Resultat erfasst → Partie verschwindet aus live; gestrige offene Partien erscheinen nicht", async () => {
  const { db, close } = await openTestDb();
  try {
    await seed(db, [
      { key: "finished", date: "2026-07-04", time: "13:00", court: "Platz 1", status: "played", result: "6:2 6:3" },
      { key: "stale-yesterday", date: "2026-07-03", time: "18:00", court: "Platz 4" },
      { key: "really-live", date: "2026-07-04", time: "14:15", court: "Platz 5" },
      // Vorherige Partie ohne erfasstes Resultat: die neuere verdrängt sie
      { key: "superseded", date: "2026-07-04", time: "12:00", court: "Platz 5" },
    ]);

    const board = await getWaidcupLive(db, TID, NOW);
    assert.deepEqual(
      board.now.map((m) => `${m.court} ${m.scheduledTime}`),
      ["Platz 5 14:15"],
    );
    assert.equal(board.upcoming.length, 0);
  } finally {
    await close();
  }
});

test("getWaidcupLive: Partie ohne Resultat faellt nach der Zeitobergrenze aus live", async () => {
  const { db, close } = await openTestDb();
  try {
    // NOW = 14:30, Obergrenze 3h → Fenster ab 11:30.
    await seed(db, [
      { key: "stale-no-result", date: "2026-07-04", time: "11:00", court: "Platz 8" }, // 3.5h her → raus
      { key: "still-live", date: "2026-07-04", time: "13:00", court: "Platz 9" }, // 1.5h her → live
    ]);

    const board = await getWaidcupLive(db, TID, NOW);
    assert.deepEqual(
      board.now.map((m) => `${m.court} ${m.scheduledTime}`),
      ["Platz 9 13:00"],
    );
  } finally {
    await close();
  }
});

test("getWaidcupMatches: liefert nur Matches des konfigurierten Turniers", async () => {
  const { db, close } = await openTestDb();
  try {
    await db
      .insertInto("tournament_events")
      .values([
        { tournament_id: TID, event_id: 1, tournament_name: "Waidcup (Test)", event_name: "MS A", discipline: "MS", source_descr: null, sort_order: 0, updated_at: "x" },
        { tournament_id: 12345, event_id: 1, tournament_name: "Anderes", event_name: "WS A", discipline: "WS", source_descr: null, sort_order: 0, updated_at: "x" },
      ])
      .execute();
    await seed(db, [{ key: "m1", date: "2026-07-04", time: "10:00", status: "played", result: "6:0 6:0" }]);
    await db
      .insertInto("tournament_matches")
      .values({
        tournament_id: 12345, event_id: 1, match_key: "fremd", tournament_name: "Anderes", event_name: "WS A", mode: "Draw",
        pool_name: "", round_name: "", scheduled_date: "", scheduled_time: "", court: "", player1_name: "X", player2_name: "Y",
        result: "", status: "open", winner_side: 0, sort_order: 0, updated_at: "x",
      })
      .execute();

    const matches = await getWaidcupMatches(db, TID);
    assert.equal(matches.length, 1);
    assert.equal(matches[0]!.matchKey, "m1");
  } finally {
    await close();
  }
});

test("getWaidcupOrderOfPlay: Draw behält die Runde, Round-robin zeigt nur den Event (roundName leer)", async () => {
  const { db, close } = await openTestDb();
  try {
    await seed(db, [
      { key: "draw", event: "MS R1/R5", mode: "Draw", round: "Viertelfinal", date: "2026-07-04", time: "10:00", court: "Platz 1" },
      { key: "rr", event: "DM A R1/R5", mode: "Round-robin", round: "Mixed", date: "2026-07-04", time: "11:00", court: "Platz 2" },
    ]);

    const board = await getWaidcupOrderOfPlay(db, TID, NOW);
    const draw = board.find((m) => m.court === "Platz 1");
    const rr = board.find((m) => m.court === "Platz 2");
    // Draw: Runde bleibt → Zeile „MS R1/R5 Viertelfinal".
    assert.equal(draw?.roundName, "Viertelfinal");
    assert.equal(draw?.eventName, "MS R1/R5");
    // Round-robin: Gruppe („Mixed") wird nicht als Runde geführt → nur der Event.
    assert.equal(rr?.roundName, "");
    assert.equal(rr?.eventName, "DM A R1/R5");
  } finally {
    await close();
  }
});

test("getWaidcupOrderOfPlay: anwesende Spieler (Check-In) bekommen side*Present=true", async () => {
  const { db, close } = await openTestDb();
  try {
    await seed(db, [
      { key: "cm1", date: "2026-07-04", time: "10:00", court: "Platz 1", p1: "Weiss Xenia (R5)", p2: "Roth Anna (R6)" },
    ]);
    // Nur Weiss Xenia für heute (2026-07-04) eingecheckt.
    await setWaidcupCheckin(db, TID, waidcupPersonKey("Weiss Xenia (R5)"), "2026-07-04", true, "2026-07-04T09:00:00Z");

    const board = await getWaidcupOrderOfPlay(db, TID, NOW);
    const match = board.find((m) => m.court === "Platz 1")!;
    assert.deepEqual(match.side1Present, [true]); // anwesend
    assert.deepEqual(match.side2Present, [false]); // nicht eingecheckt
  } finally {
    await close();
  }
});

test("getWaidcupPlayerUrls: löst über das Register auf (auch quellenübergreifend)", async () => {
  const { db, close } = await openTestDb();
  try {
    // Waidcup-Match nennt den Spieler, die URL kommt aber aus dem Register (z. B. Kader),
    // nicht aus tournament_players des Turniers.
    await upsertPlayer(db, {
      name: "Rauch Markus (R4)",
      url: "https://www.mytennis.ch/de/spieler/177712",
      member: true,
      memberSource: "roster",
    });
    await seed(db, [{ key: "m-registry", p1: "Rauch Markus (R4)", p2: "Aepli Daniel (R4)" }]);

    const map = await getWaidcupPlayerUrls(db, TID);
    assert.equal(map[playerNameKey("Markus Rauch")], "https://www.mytennis.ch/de/spieler/177712");
  } finally {
    await close();
  }
});
