import assert from "node:assert/strict";
import { test } from "node:test";
import { playerNameKey, type TournamentMatchStatus } from "@tcw/shared";
import type { TcwDb } from "../db/kysely.js";
import { openTestDb } from "../db/test-db.js";
import {
  loadTournamentEvents,
  lockTournament,
  readTournamentConfigs,
  replaceTournamentData,
  upsertEventExtras,
  type EventImport,
} from "./tournament-store.js";

function registration(playerKey: string, note: string | null) {
  return {
    playerKey,
    playerName: `Player ${playerKey}`,
    playerName2: null,
    firstName: "Player",
    lastName: playerKey,
    firstName2: "",
    lastName2: "",
    licenseNumber: null,
    licenseNumber2: null,
    confirmed: 1,
    ranking: "R5",
    ranking2: null,
    registeredOn: "01.05.2026",
    registeredOnSort: "2026-05-01T00:00:00",
    note,
    sortOrder: 0,
    playerUrl: "",
    playerUrl2: "",
  };
}

test("replaceTournamentData spiegelt Spieler ins Register (non-member, mit URL)", async () => {
  const { db: database, close } = await openTestDb();
  try {
    const events: EventImport[] = [
      {
        meta: { eventId: 1, eventName: "MS", discipline: "MS", mode: "Draw", isDouble: false, sortOrder: 1 },
        registrations: [
          {
            playerKey: "k1",
            playerName: "Till Novak",
            playerName2: null,
            firstName: "Till",
            lastName: "Novak",
            firstName2: "",
            lastName2: "",
            licenseNumber: "1",
            licenseNumber2: null,
            confirmed: 1,
            ranking: "R4",
            ranking2: null,
            registeredOn: "",
            registeredOnSort: "",
            note: null,
            sortOrder: 0,
            playerUrl: "https://www.mytennis.ch/de/spieler/19799660",
            playerUrl2: "",
          },
        ],
        matches: [],
        pools: [],
        bracket: null,
      },
    ];

    await replaceTournamentData(database, 158138, "Waidcup", events, new Date().toISOString());

    const nameKey = playerNameKey("Till Novak");
    const row = await database
      .selectFrom("player_registry")
      .select(["profile_url", "is_tcw_member"])
      .where("name_key", "=", nameKey)
      .executeTakeFirst();
    assert.equal(row?.profile_url, "https://www.mytennis.ch/de/spieler/19799660");
    assert.equal(row?.is_tcw_member, 0);
  } finally {
    await close();
  }
});

test("Turnier-Import setzt tournament_players.registry_id (weicher Link)", async () => {
  const { db: database, close } = await openTestDb();
  try {
    const events: EventImport[] = [
      {
        meta: { eventId: 1, eventName: "MS", discipline: "MS", mode: "Draw", isDouble: false, sortOrder: 1 },
        registrations: [
          {
            playerKey: "k1",
            playerName: "Till Novak",
            playerName2: null,
            firstName: "Till",
            lastName: "Novak",
            firstName2: "",
            lastName2: "",
            licenseNumber: "1",
            licenseNumber2: null,
            confirmed: 1,
            ranking: "R4",
            ranking2: null,
            registeredOn: "",
            registeredOnSort: "",
            note: null,
            sortOrder: 0,
            playerUrl: "https://www.mytennis.ch/de/spieler/19799660",
            playerUrl2: "",
          },
        ],
        matches: [],
        pools: [],
        bracket: null,
      },
    ];

    await replaceTournamentData(database, 158138, "Waidcup", events, new Date().toISOString());

    const row = await database
      .selectFrom("tournament_players as tp")
      .innerJoin("player_registry as r", "r.id", "tp.registry_id")
      .select(["tp.registry_id", "r.profile_url"])
      .executeTakeFirst();
    assert.ok(row?.registry_id && row.registry_id > 0);
    assert.equal(row.profile_url, "https://www.mytennis.ch/de/spieler/19799660");
  } finally {
    await close();
  }
});

test("loadTournamentEvents liest ranking aus dem Register (aktuell), nicht aus dem Import-Snapshot", async () => {
  const { db: database, close } = await openTestDb();
  try {
    const events: EventImport[] = [
      {
        meta: { eventId: 1, eventName: "MS", discipline: "MS", mode: "Draw", isDouble: false, sortOrder: 1 },
        registrations: [
          {
            playerKey: "k1",
            playerName: "Till Novak",
            playerName2: null,
            firstName: "Till",
            lastName: "Novak",
            firstName2: "",
            lastName2: "",
            licenseNumber: "1",
            licenseNumber2: null,
            confirmed: 1,
            ranking: "R1",
            ranking2: null,
            registeredOn: "",
            registeredOnSort: "",
            note: null,
            sortOrder: 0,
            playerUrl: "https://www.mytennis.ch/de/spieler/19799660",
            playerUrl2: "",
          },
        ],
        matches: [],
        pools: [],
        bracket: null,
      },
    ];

    // Import spiegelt "R1" nur noch als Klassierung ins Register (tournament_players
    // hat seit Task 4 keine ranking-Spalte mehr befüllt).
    await replaceTournamentData(database, 158138, "Waidcup", events, new Date().toISOString());

    // Das Register wird danach unabhängig aktualisiert (z. B. durch einen CM-Import) –
    // die aktuelle Klassierung weicht jetzt vom Import-Wert ab.
    await database
      .updateTable("player_registry")
      .set({ klassierung: "R7" })
      .where("name_key", "=", playerNameKey("Till Novak"))
      .execute();

    const { events: loadedEvents } = await loadTournamentEvents(database, 158138);
    const player = loadedEvents[0]?.players.find((p) => p.playerKey === "k1");
    assert.ok(player, "Registrierung muss trotz LEFT JOIN erhalten bleiben");
    assert.equal(player!.ranking, "R7", "ranking muss aus dem Register (aktuell) kommen, nicht aus einem Snapshot");

  } finally {
    await close();
  }
});

test("replaceTournamentData speichert auch Spieler ohne Notiz (kein OR-IGNORE-Verlust)", async () => {
  const { db: database, close } = await openTestDb();
  try {
    const events: EventImport[] = [
      {
        meta: { eventId: 1, eventName: "WS A R1/R5", discipline: "WS", mode: "Draw", isDouble: false, sortOrder: 0 },
        registrations: [registration("a", null), registration("b", "Kommentar"), registration("c", null)],
        matches: [],
        pools: [],
        bracket: null,
      },
    ];

    await replaceTournamentData(database, 158138, "Waidcup", events, "2026-06-26T00:00:00Z");

    const count = await database
      .selectFrom("tournament_players")
      .select((eb) => eb.fn.countAll<number>().as("total"))
      .where("tournament_id", "=", 158138)
      .executeTakeFirstOrThrow();
    assert.equal(count.total, 3);
  } finally {
    await close();
  }
});

const CM = 158133;

function eventWith(result: string): EventImport {
  return {
    meta: { eventId: 100, eventName: "WS 40+", discipline: "WS", mode: "rr", isDouble: false, sortOrder: 0 },
    registrations: [],
    matches: [
      {
        matchKey: "rr:100:1",
        eventId: 100,
        eventName: "WS 40+",
        mode: "rr",
        poolName: "Gruppe A",
        roundName: "",
        scheduledDate: "",
        scheduledTime: "",
        court: "",
        player1Name: "A. Spieler",
        player1Name2: "",
        player2Name: "B. Gegner",
        player2Name2: "",
        result,
        status: (result === "" ? "open" : "played") as TournamentMatchStatus,
        winnerSide: result === "" ? 0 : 1,
      },
    ],
    pools: [],
    bracket: null,
  };
}

async function seenOf(db: TcwDb): Promise<string | null> {
  const row = await db
    .selectFrom("tournament_matches")
    .select("result_seen_at")
    .where("match_key", "=", "rr:100:1")
    .executeTakeFirst();
  return row?.result_seen_at ?? null;
}
async function updatedOf(db: TcwDb): Promise<string> {
  const row = await db
    .selectFrom("tournament_matches")
    .select("updated_at")
    .where("match_key", "=", "rr:100:1")
    .executeTakeFirstOrThrow();
  return row.updated_at;
}

test("result_seen_at: leer→Ergebnis stempelt den Zeitpunkt, danach unverändert", async () => {
  const { db, close } = await openTestDb();
  try {
    await replaceTournamentData(db, CM, "Clubmeisterschaft", [eventWith("")], "2026-06-30T10:00:00.000Z");
    assert.equal(await seenOf(db), null);

    await replaceTournamentData(db, CM, "Clubmeisterschaft", [eventWith("6:4 6:2")], "2026-07-01T18:00:00.000Z");
    assert.equal(await seenOf(db), "2026-07-01T18:00:00.000Z");
    const firstUpdated = await updatedOf(db);

    // Gleicher Stand, späterer Import → nichts geschrieben (updated_at + seen bleiben).
    await replaceTournamentData(db, CM, "Clubmeisterschaft", [eventWith("6:4 6:2")], "2026-07-02T18:00:00.000Z");
    assert.equal(await seenOf(db), "2026-07-01T18:00:00.000Z");
    assert.equal(await updatedOf(db), firstUpdated);
  } finally {
    await close();
  }
});

test("result_seen_at: vorbestehendes Ergebnis (Altbestand) bekommt kein erfundenes Datum", async () => {
  const { db, close } = await openTestDb();
  try {
    await db.insertInto("tournament_matches").values({
      tournament_id: 158133, event_id: 100, match_key: "rr:100:1", tournament_name: "Clubmeisterschaft",
      event_name: "WS 40+", mode: "rr", pool_name: "Gruppe A", round_name: "", scheduled_date: "",
      scheduled_time: "", court: "", player1_name: "A. Spieler", player1_name_2: "", player2_name: "B. Gegner",
      player2_name_2: "", result: "6:4 6:2", status: "played", winner_side: 1, sort_order: 0, updated_at: "x",
      result_seen_at: null,
    }).execute();
    await replaceTournamentData(db, CM, "Clubmeisterschaft", [eventWith("6:4 6:2")], "2026-07-05T18:00:00.000Z");
    assert.equal(await seenOf(db), null);
  } finally {
    await close();
  }
});

test("readTournamentConfigs sortiert Namen ohne Gross-/Kleinschreibung (wie COLLATE NOCASE)", async () => {
  const { db, close } = await openTestDb();
  try {
    await db.insertInto("tournaments").values([
      { name: "Beta", swisstennis_tournament_id: 1, active: 1 },
      { name: "alpha", swisstennis_tournament_id: 2, active: 1 },
      { name: "aus", swisstennis_tournament_id: 3, active: 0 },
    ]).execute();
    assert.deepEqual((await readTournamentConfigs(db, true)).map((c) => c.name), ["alpha", "Beta"]);
    assert.deepEqual((await readTournamentConfigs(db, false)).map((c) => c.name), ["alpha", "aus", "Beta"]);
  } finally {
    await close();
  }
});

test("überlappende Aktualisierungen (Knopf + Stundenjob) scheitern nicht am neuen Spiel", async () => {
  const { db, close } = await openTestDb();
  try {
    await Promise.all([
      replaceTournamentData(db, CM, "Clubmeisterschaft", [eventWith("6:4 6:2")], "2026-07-01T18:00:00.000Z"),
      replaceTournamentData(db, CM, "Clubmeisterschaft", [eventWith("6:4 6:2")], "2026-07-01T18:00:01.000Z"),
    ]);
    const rows = await db.selectFrom("tournament_matches").select("match_key").execute();
    assert.deepEqual(rows.map((row) => row.match_key), ["rr:100:1"]);
  } finally {
    await close();
  }
});

test("upsertEventExtras: wartet auf die Turniersperre des Imports", async () => {
  const { db, close } = await openTestDb();
  let release = (): void => undefined;
  try {
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const importer = db.transaction().execute(async (trx) => {
      await lockTournament(trx, 42);
      locked();
      await held;
    });
    await Promise.race([isLocked, importer]);
    let done = false;
    const upsert = upsertEventExtras(db, 42, 7, [], null).then(() => {
      done = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(done, false, "upsertEventExtras darf nicht neben dem Import schreiben");
    release();
    await importer;
    await upsert;
    const row = await db.selectFrom("tournament_event_extras").select("pools_json").where("tournament_id", "=", 42).executeTakeFirstOrThrow();
    assert.equal(row.pools_json, "[]");
  } finally {
    release();
    await close();
  }
});

test("loadTournamentEvents: gruppiert pro Event, sortiert, trennt Turniere mit gleichen Event-IDs", async () => {
  const { db: database, close } = await openTestDb();
  try {
    const event = (eventId: number, keys: Array<[string, number]>): EventImport => ({
      meta: { eventId, eventName: `E${eventId}`, discipline: "MS", mode: "Draw", isDouble: false, sortOrder: eventId },
      registrations: keys.map(([key, sortOrder]) => ({ ...registration(key, null), sortOrder })),
      matches: [],
      pools: [],
      bracket: null,
    });
    const now = new Date().toISOString();
    await replaceTournamentData(database, 1, "A", [event(1, [["k2", 1], ["k3", 0], ["k1", 0]]), event(2, [])], now);
    await replaceTournamentData(database, 2, "B", [event(1, [["other", 0]])], now);
    await upsertEventExtras(database, 1, 2, [{ poolName: "Pool A", rows: [] }], null);

    const { events } = await loadTournamentEvents(database, 1);
    assert.deepEqual(events.map((e) => e.eventId), [1, 2]);
    assert.deepEqual(events[0]!.players.map((p) => p.playerKey), ["k1", "k3", "k2"], "sort_order, dann player_key");
    assert.deepEqual(events[1]!.players, [], "Event ohne Anmeldungen");
    assert.deepEqual(events[1]!.pools.map((p) => p.poolName), ["Pool A"], "Extras landen beim richtigen Event");
    assert.deepEqual(events[0]!.pools, []);
    const other = await loadTournamentEvents(database, 2);
    assert.deepEqual(other.events[0]!.players.map((p) => p.playerKey), ["other"], "nur Anmeldungen des eigenen Turniers");
  } finally {
    await close();
  }
});
