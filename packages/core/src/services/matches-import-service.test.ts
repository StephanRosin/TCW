import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { AppConfig } from "../config.js";
import type { TcwDb } from "../db/kysely.js";
import { openTestDb } from "../db/test-db.js";
import { createMatchesImporter, MatchesNotPublishedError } from "./matches-import-service.js";
import { getMatches } from "./matches-service.js";

const CURRENT_YEAR = String(new Date().getFullYear());

const encounter = (encounterId: number, date: string) => ({
  encounterId, date, leagueName: "2L Herren", round: 1, homeTeam: { name: "Heim" }, awayTeam: { name: "Gast" }, results: "0 : 0",
});

// Synthetische club-results-Antwort: eine Gruppenbegegnung, eine Playoff-Begegnung.
const CLUB_RESULTS = { encounts: [encounter(100, "9 Mai - 10:00")], board: [encounter(200, "20 Juni - 10:00")] };
const TABLEAU = { title: "2L Herren,\n      Aufstieg Runde 4,\n      Heim - Gast,\n      0:0", leagueId: 17 };

interface Season {
  clubResults: unknown;
  tableau: unknown;
}
const SEASON: Season = { clubResults: CLUB_RESULTS, tableau: TABLEAU };
// So antwortet die API ohne Jahr, sobald die nächste Saison eröffnet, aber noch leer ist.
const EMPTY_SEASON: Season = { clubResults: null, tableau: null };

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

/** Ersetzt fetch: Antwort je Parameter `year` (laufende Saison: `ohne`), protokolliert "Endpunkt Jahr". */
function mockSwisstennis(bySeason: Record<string, Season>): string[] {
  const calls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const endpoint = url.pathname.split("/").at(-1);
    const year = url.searchParams.get("year") ?? "ohne";
    calls.push(`${endpoint} ${year}`);
    const season = bySeason[year];
    if (!season) return Response.json({ error: "Java API error: Upstream responded with HTTP 404" }, { status: 500 });
    return Response.json(endpoint === "club-results" ? season.clubResults : season.tableau);
  }) as typeof fetch;
  return calls;
}

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

async function importer() {
  const { db: database, close } = await openTestDb();
  closers.push(close);
  const config = { swisstennisTimeoutMs: 1000 } as AppConfig;
  return { database, importer: createMatchesImporter(config, database) };
}

test("importMatches: nach dem Saisonwechsel kommen Termine und Playoff-Daten aus der Jahresabfrage", async () => {
  const calls = mockSwisstennis({
    [CURRENT_YEAR]: SEASON,
    ohne: EMPTY_SEASON,
  });
  const { database, importer: matches } = await importer();

  assert.equal(await matches.importMatches(CURRENT_YEAR), 2);
  assert.ok(calls.every((path) => path.endsWith(` ${CURRENT_YEAR}`)), calls.join(", "));
  const playoff = (await getMatches(database)).matches.find((match) => match.playoff);
  assert.equal(playoff?.playoffType, "promotion");
  assert.equal(playoff?.playoffTitle, "2L Herren: Aufstieg");
});

test("importMatches: laufende Saison noch nicht archiviert (404) → Abfrage ohne Jahr", async () => {
  const calls = mockSwisstennis({ ohne: SEASON });
  const { database, importer: matches } = await importer();

  assert.equal(await matches.importMatches(CURRENT_YEAR), 2);
  assert.deepEqual(calls, [`club-results ${CURRENT_YEAR}`, "club-results ohne", "tableau-results ohne"]);
  assert.equal((await getMatches(database)).matches.find((match) => match.playoff)?.playoffLigueId, 17);
});

const PREVIOUS_YEAR = String(Number(CURRENT_YEAR) - 1);

async function matchYears(database: TcwDb): Promise<Array<{ year: string; n: number }>> {
  return database
    .selectFrom("matches")
    .select((eb) => ["year", eb.fn.countAll<number>().as("n")])
    .groupBy("year")
    .orderBy("year")
    .execute();
}

test("importMatches: liefert die Abfrage ohne Jahr noch die Vorsaison, wird nichts doppelt unter dem neuen Jahr gespeichert", async () => {
  mockSwisstennis({ [PREVIOUS_YEAR]: SEASON });
  const { database, importer: matches } = await importer();
  assert.equal(await matches.importMatches(PREVIOUS_YEAR), 2);

  // Neues Jahr: mit Jahr 404, ohne Jahr noch dieselben Begegnungen (Saisonwechsel bei SwissTennis aus).
  mockSwisstennis({ ohne: SEASON });
  await assert.rejects(matches.importMatches(CURRENT_YEAR), MatchesNotPublishedError);
  assert.deepEqual(await matchYears(database), [{ year: PREVIOUS_YEAR, n: 2 }]);

  // Erneuter Import desselben Jahres ersetzt nur, verdoppelt nicht.
  mockSwisstennis({ [PREVIOUS_YEAR]: SEASON });
  assert.equal(await matches.importMatches(PREVIOUS_YEAR), 2);
  assert.deepEqual(await matchYears(database), [{ year: PREVIOUS_YEAR, n: 2 }]);
});

test("importMatches: neue Saison noch ohne Termine → freundliche Meldung, gespeicherte Termine bleiben, kein Fehlereintrag", async () => {
  mockSwisstennis({ [PREVIOUS_YEAR]: SEASON });
  const { database, importer: matches } = await importer();
  await matches.importMatches(PREVIOUS_YEAR);

  mockSwisstennis({ ohne: EMPTY_SEASON });
  await assert.rejects(matches.importMatches(CURRENT_YEAR), (error: Error) =>
    error instanceof MatchesNotPublishedError && error.message.includes(`für ${CURRENT_YEAR} noch keine`));
  assert.deepEqual(await matchYears(database), [{ year: PREVIOUS_YEAR, n: 2 }]);
  const state = await database.selectFrom("import_state").select("last_error").where("key", "=", "matches").executeTakeFirstOrThrow();
  assert.equal(state.last_error, "");
});

test("importMatches: unlesbare Antwort bleibt ein echter Fehler", async () => {
  mockSwisstennis({ ohne: { clubResults: { message: "Wartung" }, tableau: null } });
  const { importer: matches } = await importer();
  await assert.rejects(matches.importMatches(CURRENT_YEAR), (error: Error) => !(error instanceof MatchesNotPublishedError));
});

test("importMatches: Störung der Jahresabfrage (503) in der Saison scheitert laut statt Altdaten als Erfolg zu schreiben", async () => {
  const { database, importer: matches } = await importer();
  mockSwisstennis({ ohne: SEASON });
  assert.equal(await matches.importMatches(CURRENT_YEAR), 2);

  globalThis.fetch = (async () => new Response("Service Unavailable", { status: 503 })) as typeof fetch;
  await assert.rejects(matches.importMatches(CURRENT_YEAR));
  const state = await database.selectFrom("import_state").select("last_error").where("key", "=", "matches").executeTakeFirstOrThrow();
  assert.notEqual(state.last_error, "");
  assert.deepEqual(await matchYears(database), [{ year: CURRENT_YEAR, n: 2 }]);
});

test("importMatches: eine einzelne zufällig gleiche Id blockiert die neue Saison nicht", async () => {
  mockSwisstennis({ [PREVIOUS_YEAR]: SEASON });
  const { importer: matches } = await importer();
  await matches.importMatches(PREVIOUS_YEAR);

  // Neue Saison: Gruppe neu (101, 102, 103), nur die Playoff-Id 200 kommt zufällig wieder vor.
  const nextSeason = { ...CLUB_RESULTS, encounts: [101, 102, 103].map((id) => encounter(id, "9 Mai - 10:00")) };
  mockSwisstennis({ ohne: { clubResults: nextSeason, tableau: TABLEAU } });
  assert.equal(await matches.importMatches(CURRENT_YEAR), 4);
});

test("importMatches: Playoff-Abruf scheitert → Import scheitert laut, Playoff-Daten bleiben", async () => {
  mockSwisstennis({ [PREVIOUS_YEAR]: SEASON });
  const { database, importer: matches } = await importer();
  await matches.importMatches(PREVIOUS_YEAR);

  globalThis.fetch = (async (input: string | URL | Request) =>
    String(input).includes("tableau-results") ? new Response("Service Unavailable", { status: 503 }) : Response.json(CLUB_RESULTS)) as typeof fetch;
  await assert.rejects(matches.importMatches(PREVIOUS_YEAR));
  assert.equal((await getMatches(database)).matches.find((match) => match.playoff)?.playoffTitle, "2L Herren: Aufstieg");
});

test("importMatches: zwei gleichzeitige Importe (Knopf + Stundenjob) speichern das Jahr nur einmal", async () => {
  mockSwisstennis({ [PREVIOUS_YEAR]: SEASON });
  const { database, importer: matches } = await importer();
  await Promise.all([matches.importMatches(PREVIOUS_YEAR), matches.importMatches(PREVIOUS_YEAR), matches.importMatches(PREVIOUS_YEAR)]);
  assert.deepEqual(await matchYears(database), [{ year: PREVIOUS_YEAR, n: 2 }]);
});

test("importMatches: Titel ohne erkennbare Auf-/Abstiegsrunde scheitert laut statt leere Playoff-Daten zu schreiben", async () => {
  mockSwisstennis({ [PREVIOUS_YEAR]: { clubResults: CLUB_RESULTS, tableau: null } });
  const { importer: matches } = await importer();
  await assert.rejects(matches.importMatches(PREVIOUS_YEAR), /Richtung im Titel nicht erkannt/);
});
