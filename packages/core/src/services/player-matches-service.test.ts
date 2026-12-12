import assert from "node:assert/strict";
import { test } from "node:test";
import { playerNameKey } from "@tcw/shared";
import type { TcwDb } from "../db/kysely.js";
import { sqliteNow } from "../db/kysely.js";
import { addRosterPlayer, openTestDb } from "../db/test-db.js";
import {
  getPlayerMatches,
  getTickerMatches,
  importTournaments,
  isoToSwissDate,
  suggestPlayers,
  syncOpponentUrlsFromRegistry,
  syncPlayerMatchRegistryIds,
  toSortKey,
} from "./player-matches-service.js";
import { upsertPlayer } from "./player-registry.js";

test("isoToSwissDate wandelt ISO in IC/TC-Format (D.M.YYYY ohne führende Nullen)", () => {
  assert.equal(isoToSwissDate("2026-06-24"), "24.6.2026");
  assert.equal(isoToSwissDate("2026-06-24T19:00:00+00:00"), "24.6.2026");
  assert.equal(isoToSwissDate("2026-05-07"), "7.5.2026");
  assert.equal(isoToSwissDate("24.6.2026"), "24.6.2026");
  assert.equal(isoToSwissDate(""), "");
});

test("toSortKey wandelt deutsches Datum und ISO in sortierbares ISO-Format", () => {
  assert.equal(toSortKey("7.6.2026"), "2026-06-07");
  assert.equal(toSortKey("17.05.2026"), "2026-05-17");
  assert.equal(toSortKey("2026-06-07"), "2026-06-07");
  assert.equal(toSortKey(""), "");
  // Chronologisch korrekt: 10.5. nach 7.6. (anders als String-Vergleich).
  assert.ok(toSortKey("7.6.2026") > toSortKey("10.5.2026"));
});

test("playerNameKey ist reihenfolge-unabhängig und ohne Klassierung/Diakritika", () => {
  assert.equal(playerNameKey("Rosin Stephan (R4)"), playerNameKey("Stephan Rosin"));
  assert.equal(playerNameKey("Hubeková Emma"), playerNameKey("Emma Hubekova"));
  assert.notEqual(playerNameKey("Stephan Rosin"), playerNameKey("Stefan Rosin"));
});

async function withDb(fn: (db: TcwDb) => Promise<void>): Promise<void> {
  const { db, close } = await openTestDb();
  try {
    await fn(db);
  } finally {
    await close();
  }
}

async function seedMatch(db: TcwDb): Promise<void> {
  // Begegnung 2026: Heim (Seite 1) = Gegner-Team, Gast (Seite 2) = gesuchter Spieler.
  await db
    .insertInto("player_matches")
    .values({
      match_uid: "ic:1:single:4",
      year: 2026,
      competition_code: "ic",
      competition_label: "IC 35+ NLC",
      discipline: "single",
      match_date: "2026-06-07",
      sort_key: "2026-06-07",
      s1p1_name: "Chadha Avrath",
      s1p1_key: playerNameKey("Chadha Avrath"),
      s2p1_name: "Rosin Stephan",
      s2p1_key: playerNameKey("Stephan Rosin"),
      s2p1_url: "https://example.test/rosin",
      result: "6:1 2:6 5:7",
      winner_side: 2,
      match_url: "https://example.test/encount",
      updated_at: "2026-06-08T00:00:00Z",
    })
    .execute();
}

async function insertTeam1(db: TcwDb): Promise<void> {
  await db.insertInto("team").values({ id: 1, gender: "Herren", category: "Aktiv", liga: "NLC" }).execute();
}

/** Ticker fixture: every row carries the same columns (multi-row inserts default differently per dialect). */
function tickerRow(uid: string, date: string, sort: string, upd: string) {
  return {
    match_uid: uid,
    year: 2026,
    competition_code: "cm",
    competition_label: "CM",
    discipline: "single",
    match_date: date,
    sort_key: sort,
    s1p1_name: "A Eins",
    s1p1_key: "a",
    s2p1_name: "B Zwei",
    s2p1_key: "b",
    result: "6:0 6:0",
    winner_side: 1,
    updated_at: upd,
  };
}

async function countMatches(db: TcwDb, uidLike: string): Promise<number> {
  const { n } = await db
    .selectFrom("player_matches")
    .select((eb) => eb.fn.countAll<number>().as("n"))
    .where("match_uid", "like", uidLike)
    .executeTakeFirstOrThrow();
  return n;
}

async function insertOpponentMatch(db: TcwDb, uid: string, name: string): Promise<void> {
  await db
    .insertInto("player_matches")
    .values({
      match_uid: uid,
      year: 2026,
      competition_code: "ic",
      competition_label: "Interclub",
      discipline: "single",
      s2p1_name: name,
      s2p1_key: playerNameKey(name),
      updated_at: sqliteNow(),
    })
    .execute();
}

test("getPlayerMatches dreht das Resultat auf die Perspektive des Spielers (Gast → Sieg)", () =>
  withDb(async (db) => {
    await seedMatch(db);
    const matches = await getPlayerMatches(db, playerNameKey("Stephan Rosin"));
    assert.equal(matches.length, 1);
    const match = matches[0]!;
    // Heim-Sicht "6:1 2:6 5:7" → aus Gast-/Spielersicht gespiegelt.
    assert.equal(match.result, "1:6 6:2 7:5");
    assert.equal(match.won, true); // winner_side 2 = Gast = Spieler
    assert.equal(match.competition, "IC 35+ NLC");
    assert.equal(match.partner, null);
    assert.deepEqual(
      match.opponents.map((o) => o.name),
      ["Chadha Avrath"],
    );
  }));

test("suggestPlayers ab 3 Zeichen, dedupliziert über Namens-Schlüssel", () =>
  withDb(async (db) => {
    await insertTeam1(db);
    const regId = await upsertPlayer(db, { name: "Stephan Rosin", url: "https://www.mytennis.ch/de/spieler/19799802", klassierung: "R4" });
    // Zwei Kaderpersonen mit gleichem Namen → ein Vorschlag.
    await addRosterPlayer(db, { name: "Stephan Rosin", team_id: 1, registry_id: regId });
    await addRosterPlayer(db, { name: "Stephan Rosin", team_id: 1 });
    assert.equal((await suggestPlayers(db, "Ro")).length, 0); // < 3 Zeichen
    const hits = await suggestPlayers(db, "Rosin");
    assert.equal(hits.length, 1);
    assert.equal(hits[0]!.key, playerNameKey("Stephan Rosin"));
    assert.equal(hits[0]!.url, "https://www.mytennis.ch/de/spieler/19799802");
    // SQLite's LIKE ignored ASCII case; PostgreSQL must match the same way.
    assert.equal((await suggestPlayers(db, "rOSIN")).length, 1);
  }));

test("suggestPlayers liest Klassierung + mytennis-URL aus dem Register, nicht aus den players-Spalten", () =>
  withDb(async (db) => {
    await insertTeam1(db);
    // Register-Eintrag mit den "wahren" Werten (Register-Klassierung + Profil-URL).
    const registryUrl = "https://www.mytennis.ch/de/spieler/177712";
    const regId = await upsertPlayer(db, { name: "Markus Rauch", url: registryUrl, klassierung: "R7" });
    // Der Spieler wird nur noch über registry_id mit dem Register verknüpft; Klassierung
    // und URL liegen ausschliesslich im Register (players-Spalten wurden gedroppt).
    await addRosterPlayer(db, { name: "Markus Rauch", team_id: 1, registry_id: regId });
    const hits = await suggestPlayers(db, "Rauch");
    assert.equal(hits.length, 1);
    assert.equal(hits[0]!.klassierung, "R7", "Klassierung muss aus dem Register kommen, nicht aus players.klassierung");
    assert.equal(hits[0]!.url, registryUrl, "url muss aus dem Register kommen, nicht aus players.myTennisID");
  }));

test("getTickerMatches liefert die neuesten Matches zuerst und respektiert das Limit", () =>
  withDb(async (db) => {
    await db
      .insertInto("player_matches")
      .values([
        tickerRow("t:1", "1.6.2026", "2026-06-01", "2026-06-01T10:00:00Z"),
        tickerRow("t:2", "3.6.2026", "2026-06-03", "2026-06-03T10:00:00Z"),
        tickerRow("t:3", "2.6.2026", "2026-06-02", "2026-06-02T10:00:00Z"),
      ])
      .execute();

    const all = await getTickerMatches(db);
    assert.deepEqual(all.map((m) => m.date), ["3.6.2026", "2.6.2026", "1.6.2026"]);
    assert.deepEqual(all[0]!.side1, [{ name: "A Eins", url: null }]);
    assert.equal(all[0]!.winnerSide, 1);

    const limited = await getTickerMatches(db, 2);
    assert.equal(limited.length, 2);
  }));

test("getTickerMatches ohne Limit liefert ALLE Matches (auch über 30 hinaus)", () =>
  withDb(async (db) => {
    const rows = [];
    for (let i = 0; i < 42; i += 1) {
      const day = String((i % 28) + 1).padStart(2, "0");
      rows.push(tickerRow(`t:${i}`, `${i + 1}.6.2026`, `2026-06-${day}`, `2026-06-${day}T10:00:00Z`));
    }
    await db.insertInto("player_matches").values(rows).execute();
    assert.equal((await getTickerMatches(db)).length, 42, "Default = kein Limit");
    assert.equal((await getTickerMatches(db, 30)).length, 30, "explizites Limit greift weiterhin");
  }));

test("importTournaments ignoriert inaktive Turniere und entfernt deren Altbestand", () =>
  withDb(async (db) => {
    await db
      .insertInto("tournaments")
      .values([
        { name: "Waidcup 2026", swisstennis_tournament_id: 158138, active: 1 },
        { name: "Waidcup TEST", swisstennis_tournament_id: 999001, active: 0 },
      ])
      .execute();

    const match = (tid: number, tname: string) => ({
      tournament_id: tid,
      event_id: 1,
      match_key: "m1",
      tournament_name: tname,
      event_name: "MS A R1/R5",
      mode: "tree",
      player1_name: "Echt Emil",
      player2_name: "Real Rita",
      result: "6:1 6:2",
      status: "played",
      winner_side: 1,
      updated_at: "2026-07-01T10:00:00Z",
    });
    await db.insertInto("tournament_matches").values([match(158138, "Waidcup 2026"), match(999001, "Waidcup TEST")]).execute();

    // Altbestand: Dummy-Match aus dem Testturnier wurde frueher schon importiert.
    await db
      .insertInto("player_matches")
      .values({
        match_uid: "tour:999001:1:m1",
        year: 2026,
        competition_code: "waidcup",
        competition_label: "Waidcup",
        discipline: "single",
        match_date: "1.7.2026",
        sort_key: "2026-07-01",
        s1p1_name: "Dummy Doris",
        s1p1_key: "dorisdummy",
        s2p1_name: "Fake Fred",
        s2p1_key: "fakefred",
        result: "6:0 6:0",
        winner_side: 1,
        updated_at: "2026-07-01T10:00:00Z",
      })
      .execute();

    await importTournaments(db, "2026", "2026-07-02T12:00:00Z");

    const ticker = await getTickerMatches(db);
    assert.equal(ticker.length, 1);
    assert.equal(ticker[0]!.side1[0]!.name, "Echt Emil");
    assert.equal(await countMatches(db, "tour:999001:%"), 0);
  }));

test("importTournaments entfernt Zeilen, deren Partie es nicht mehr gibt", () =>
  withDb(async (db) => {
    // Echter Fall vom 06.09.2026: Die neue Swisstennis-API liefert für
    // Gruppenspiele keine `rRMatchId` mehr, weshalb der Import auf einen
    // Namens-Hash umstellte. Dadurch änderte sich der match_key JEDER
    // Gruppenpartie – die Zeilen unter dem alten Schlüssel blieben liegen und
    // erschienen im Ticker ein zweites Mal.
    await db.insertInto("tournaments").values({ name: "Clubmeisterschaft", swisstennis_tournament_id: 158133, active: 1 }).execute();
    await db
      .insertInto("tournament_matches")
      .values({
        tournament_id: 158133,
        event_id: 42,
        match_key: "rr:42:rr_neuerhash",
        tournament_name: "Clubmeisterschaft",
        event_name: "MS A",
        mode: "Round-robin",
        player1_name: "Rüede Manuel",
        player2_name: "Partal Onur",
        result: "7:5 2:6 13:11",
        status: "played",
        winner_side: 1,
        updated_at: "2026-09-06T14:52:00Z",
      })
      .execute();
    // Altbestand unter dem früheren Schlüssel (echte Swisstennis-ID).
    await db
      .insertInto("player_matches")
      .values({
        match_uid: "tour:158133:42:rr:42:4491290",
        year: 2026,
        competition_code: "cm",
        competition_label: "CM",
        discipline: "single",
        match_date: "15.6.2026",
        sort_key: "2026-06-15",
        s1p1_name: "Manuel Rüede (R5)",
        s1p1_key: "manuelruede",
        s2p1_name: "Onur Partal (R7)",
        s2p1_key: "onurpartal",
        result: "7:5 2:6 13:11",
        winner_side: 1,
        updated_at: "2026-06-15T10:00:00Z",
      })
      .execute();

    await importTournaments(db, "2026", "2026-09-06T14:52:00Z");

    const ticker = await getTickerMatches(db);
    assert.equal(ticker.length, 1, "die Partie darf nur einmal im Ticker stehen");
    assert.equal(await countMatches(db, "%:4491290"), 0, "die Zeile unter dem alten Schlüssel muss verschwinden");
  }));

test("importTournaments: Re-Import setzt URL und registry_id der Slots zurück (wie SQLite-REPLACE)", () =>
  withDb(async (db) => {
    await db.insertInto("tournaments").values({ name: "Waidcup 2026", swisstennis_tournament_id: 158138, active: 1 }).execute();
    await db
      .insertInto("tournament_matches")
      .values({
        tournament_id: 158138,
        event_id: 1,
        match_key: "m1",
        tournament_name: "Waidcup 2026",
        event_name: "MS A",
        mode: "tree",
        player1_name: "Echt Emil",
        player2_name: "Real Rita",
        result: "6:1 6:2",
        status: "played",
        winner_side: 1,
        updated_at: "2026-07-01T10:00:00Z",
      })
      .execute();
    await importTournaments(db, "2026", "2026-07-02T12:00:00Z");
    await db
      .updateTable("player_matches")
      .set({ s1p1_url: "https://www.mytennis.ch/de/spieler/1", s1p1_registry_id: 7 })
      .where("match_uid", "=", "tour:158138:1:m1")
      .execute();

    await importTournaments(db, "2026", "2026-07-03T12:00:00Z");

    const row = await db
      .selectFrom("player_matches")
      .select(["s1p1_url", "s1p1_registry_id", "updated_at"])
      .where("match_uid", "=", "tour:158138:1:m1")
      .executeTakeFirstOrThrow();
    assert.deepEqual(row, { s1p1_url: null, s1p1_registry_id: null, updated_at: "2026-07-03T12:00:00Z" });
  }));

test("syncOpponentUrlsFromRegistry füllt leere Gegner-URLs aus dem Register", () =>
  withDb(async (db) => {
    await upsertPlayer(db, { name: "Extern Gegner", url: "https://www.mytennis.ch/de/spieler/424242" });
    await insertOpponentMatch(db, "u1", "Extern Gegner");
    const filled = await syncOpponentUrlsFromRegistry(db);
    assert.equal(filled, 1);
    const row = await db.selectFrom("player_matches").select("s2p1_url").where("match_uid", "=", "u1").executeTakeFirstOrThrow();
    assert.equal(row.s2p1_url, "https://www.mytennis.ch/de/spieler/424242");
  }));

test("syncPlayerMatchRegistryIds füllt Slot-registry_id aus dem Register (eindeutig)", () =>
  withDb(async (db) => {
    const regId = await upsertPlayer(db, { name: "Extern Gegner", url: "https://www.mytennis.ch/de/spieler/424242" });
    await insertOpponentMatch(db, "u1", "Extern Gegner");
    const filled = await syncPlayerMatchRegistryIds(db);
    assert.equal(filled, 1);
    const row = await db.selectFrom("player_matches").select("s2p1_registry_id").where("match_uid", "=", "u1").executeTakeFirstOrThrow();
    assert.equal(row.s2p1_registry_id, regId);
  }));

test("syncPlayerMatchRegistryIds lässt mehrdeutige Namensschlüssel NULL (kein falscher Link)", () =>
  withDb(async (db) => {
    // Zwei verschiedene mytennis-IDs, aber derselbe name_key → mehrdeutig.
    await upsertPlayer(db, { name: "Doppel Gänger", url: "https://www.mytennis.ch/de/spieler/111111" });
    await upsertPlayer(db, { name: "Doppel Gänger", url: "https://www.mytennis.ch/de/spieler/222222" });
    const key = playerNameKey("Doppel Gänger");
    const existing = await db
      .selectFrom("player_registry")
      .select((eb) => eb.fn.countAll<number>().as("n"))
      .where("name_key", "=", key)
      .executeTakeFirstOrThrow();
    assert.equal(existing.n, 2);
    await insertOpponentMatch(db, "u2", "Doppel Gänger");
    const filled = await syncPlayerMatchRegistryIds(db);
    assert.equal(filled, 0);
    const row = await db.selectFrom("player_matches").select("s2p1_registry_id").where("match_uid", "=", "u2").executeTakeFirstOrThrow();
    assert.equal(row.s2p1_registry_id, null);
  }));

// Review 6bbe379, Befund 3: ein aktiv gebliebenes Vorjahresturnier darf beim Saisonwechsel nicht in den neuen Ticker.
test("importTournaments: die Saison kommt aus dem Spieldatum, nicht aus dem Import-Jahr", () =>
  withDb(async (db) => {
    await db.insertInto("tournaments").values({ name: "Waidcup 2026", swisstennis_tournament_id: 158138, active: 1 }).execute();
    const base = { tournament_id: 158138, event_id: 7, tournament_name: "Waidcup 2026", event_name: "MS R4/R6", mode: "KO",
      player2_name: "Gegner Gustav", status: "played", winner_side: 1, updated_at: "2026-07-01T18:00:00Z" };
    await db.insertInto("tournament_matches").values([
      { ...base, match_key: "ko:1", player1_name: "Muster Anna", result: "6:3 6:4", scheduled_date: "2026-07-01" },
      // Ohne Termin, Ergebnis erst im Folgejahr gesehen: gehört trotzdem zur Saison des Turniers.
      { ...base, match_key: "ko:2", player1_name: "Beispiel Tim", result: "6:1 6:1", scheduled_date: null, result_seen_at: "2027-01-03T10:00:00Z" },
    ]).execute();
    const seasons = async () => (await db.selectFrom("player_matches").select(["match_uid", "year"]).orderBy("match_uid").execute())
      .map((r) => `${r.match_uid}=${r.year}`);

    await importTournaments(db, "2026", sqliteNow());
    assert.deepEqual(await seasons(), ["tour:158138:7:ko:1=2026", "tour:158138:7:ko:2=2026"]);
    // Neuer Interclub-Spielplan 2027 → erneuter Import mit 2027: nichts wechselt die Saison.
    await importTournaments(db, "2027", sqliteNow());
    assert.deepEqual(await seasons(), ["tour:158138:7:ko:1=2026", "tour:158138:7:ko:2=2026"]);
  }));
