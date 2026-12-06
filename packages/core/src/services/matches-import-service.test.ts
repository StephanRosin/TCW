import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { AppConfig } from "../config.js";
import type { TcwDb } from "../db/kysely.js";
import { openTestDb } from "../db/test-db.js";
import { createMatchesImporter, MatchesNotPublishedError } from "./matches-import-service.js";
import { getMatches } from "./matches-service.js";

const CURRENT_YEAR = String(new Date().getFullYear());

// Synthetischer ClubResult: eine Gruppenbegegnung, eine Playoff-Begegnung.
const CLUB_RESULT = `<?xml version="1.0" standalone="yes"?>
<I2cm><Today day="6" month="11" year="2026"/>
  <Encounts><Encount id="100" nbRound="1" validated="0">
    <HomeTeam>Heim</HomeTeam><VisitTeam>Gast</VisitTeam><Ligue><Text>2L Herren</Text></Ligue>
    <Schedule Month="4" Day="9" Hour="10" Minute="0"/>
  </Encount></Encounts>
  <Tableaux><Encount id="200" validated="0">
    <HomeTeam>Heim</HomeTeam><VisitTeam>Gast</VisitTeam><Ligue><Text>2L Herren</Text></Ligue>
    <Schedule Month="5" Day="20" Hour="10" Minute="0"/>
  </Encount></Tableaux>
</I2cm>`;

const DRAW_META = `<?xml version="1.0" standalone="yes"?>
<I2cm><DrawResults LigueId="17" Promotion="1"><Title>Aufstiegsrunde</Title></DrawResults></I2cm>`;

// So antwortet `/ic/`, sobald die nächste Saison eröffnet, aber noch leer ist.
const EMPTY_SEASON = `<?xml version="1.0" standalone="yes"?><I2cm><Today day="6" month="11" year="2026"/></I2cm>`;

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

/** Ersetzt fetch: Antwort je Servlet-Segment (`ic`, `ic2026`, …) und Servlet, protokolliert die Aufrufe. */
function mockSwisstennis(bySegment: Record<string, { ClubResult: string; DrawResults: string }>): string[] {
  const calls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    const [, segment = "", , servlet = ""] = url.pathname.split("/");
    const body = bySegment[segment]?.[servlet as "ClubResult" | "DrawResults"];
    return new Response(body ?? "Not Found", {
      status: body === undefined ? 404 : 200,
      headers: { "content-type": "text/xml;charset=utf-8" },
    });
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

test("importMatches: nach dem Saisonwechsel kommen Termine und Playoff-Daten aus dem Jahrespfad", async () => {
  const calls = mockSwisstennis({
    [`ic${CURRENT_YEAR}`]: { ClubResult: CLUB_RESULT, DrawResults: DRAW_META },
    ic: { ClubResult: EMPTY_SEASON, DrawResults: EMPTY_SEASON },
  });
  const { database, importer: matches } = await importer();

  assert.equal(await matches.importMatches(CURRENT_YEAR), 2);
  assert.ok(calls.every((path) => path.startsWith(`/ic${CURRENT_YEAR}/`)), calls.join(", "));
  const playoff = (await getMatches(database)).matches.find((match) => match.playoff);
  assert.equal(playoff?.playoffType, "promotion");
  assert.equal(playoff?.playoffTitle, "Aufstiegsrunde");
});

test("importMatches: laufende Saison noch nicht archiviert (404) → Pfad ohne Jahr", async () => {
  const calls = mockSwisstennis({ ic: { ClubResult: CLUB_RESULT, DrawResults: DRAW_META } });
  const { database, importer: matches } = await importer();

  assert.equal(await matches.importMatches(CURRENT_YEAR), 2);
  assert.deepEqual(calls, [`/ic${CURRENT_YEAR}/servlet/ClubResult`, "/ic/servlet/ClubResult", "/ic/servlet/DrawResults"]);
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

test("importMatches: liefert /ic/ noch die Vorsaison, wird nichts doppelt unter dem neuen Jahr gespeichert", async () => {
  mockSwisstennis({ [`ic${PREVIOUS_YEAR}`]: { ClubResult: CLUB_RESULT, DrawResults: DRAW_META } });
  const { database, importer: matches } = await importer();
  assert.equal(await matches.importMatches(PREVIOUS_YEAR), 2);

  // Neues Jahr: Jahrespfad 404, `/ic/` zeigt noch dieselben Begegnungen (Saisonwechsel bei SwissTennis aus).
  mockSwisstennis({ ic: { ClubResult: CLUB_RESULT, DrawResults: DRAW_META } });
  await assert.rejects(matches.importMatches(CURRENT_YEAR), MatchesNotPublishedError);
  assert.deepEqual(await matchYears(database), [{ year: PREVIOUS_YEAR, n: 2 }]);

  // Erneuter Import desselben Jahres ersetzt nur, verdoppelt nicht.
  mockSwisstennis({ [`ic${PREVIOUS_YEAR}`]: { ClubResult: CLUB_RESULT, DrawResults: DRAW_META } });
  assert.equal(await matches.importMatches(PREVIOUS_YEAR), 2);
  assert.deepEqual(await matchYears(database), [{ year: PREVIOUS_YEAR, n: 2 }]);
});

test("importMatches: neue Saison noch ohne Termine → freundliche Meldung, gespeicherte Termine bleiben, kein Fehlereintrag", async () => {
  mockSwisstennis({ [`ic${PREVIOUS_YEAR}`]: { ClubResult: CLUB_RESULT, DrawResults: DRAW_META } });
  const { database, importer: matches } = await importer();
  await matches.importMatches(PREVIOUS_YEAR);

  mockSwisstennis({ ic: { ClubResult: EMPTY_SEASON, DrawResults: EMPTY_SEASON } });
  await assert.rejects(matches.importMatches(CURRENT_YEAR), (error: Error) =>
    error instanceof MatchesNotPublishedError && error.message.includes(`für ${CURRENT_YEAR} noch keine`));
  assert.deepEqual(await matchYears(database), [{ year: PREVIOUS_YEAR, n: 2 }]);
  const state = await database.selectFrom("import_state").select("last_error").where("key", "=", "matches").executeTakeFirstOrThrow();
  assert.equal(state.last_error, "");
});

test("importMatches: unlesbare Antwort bleibt ein echter Fehler", async () => {
  mockSwisstennis({ ic: { ClubResult: "<html>Wartung</html>", DrawResults: "" } });
  const { importer: matches } = await importer();
  await assert.rejects(matches.importMatches(CURRENT_YEAR), (error: Error) => !(error instanceof MatchesNotPublishedError));
});

test("importMatches: Störung am Jahrespfad (503) in der Saison scheitert laut statt Altdaten als Erfolg zu schreiben", async () => {
  const { database, importer: matches } = await importer();
  mockSwisstennis({ ic: { ClubResult: CLUB_RESULT, DrawResults: DRAW_META } });
  assert.equal(await matches.importMatches(CURRENT_YEAR), 2);

  globalThis.fetch = (async () => new Response("Service Unavailable", { status: 503 })) as typeof fetch;
  await assert.rejects(matches.importMatches(CURRENT_YEAR));
  const state = await database.selectFrom("import_state").select("last_error").where("key", "=", "matches").executeTakeFirstOrThrow();
  assert.notEqual(state.last_error, "");
  assert.deepEqual(await matchYears(database), [{ year: CURRENT_YEAR, n: 2 }]);
});

test("importMatches: eine einzelne zufällig gleiche Id blockiert die neue Saison nicht", async () => {
  mockSwisstennis({ [`ic${PREVIOUS_YEAR}`]: { ClubResult: CLUB_RESULT, DrawResults: DRAW_META } });
  const { importer: matches } = await importer();
  await matches.importMatches(PREVIOUS_YEAR);

  // Neue Saison: Gruppe neu (101, 102, 103), nur die Playoff-Id 200 kommt zufällig wieder vor.
  const nextSeason = CLUB_RESULT.replace('id="100"', 'id="101"').replace(
    "</Encounts>",
    '<Encount id="102" nbRound="2" validated="0"><HomeTeam>Heim</HomeTeam><VisitTeam>Gast</VisitTeam></Encount><Encount id="103" nbRound="3" validated="0"><HomeTeam>Heim</HomeTeam><VisitTeam>Gast</VisitTeam></Encount></Encounts>',
  );
  mockSwisstennis({ ic: { ClubResult: nextSeason, DrawResults: DRAW_META } });
  assert.equal(await matches.importMatches(CURRENT_YEAR), 4);
});

test("importMatches: Playoff-Abruf scheitert → Import scheitert laut, Playoff-Daten bleiben", async () => {
  mockSwisstennis({ [`ic${PREVIOUS_YEAR}`]: { ClubResult: CLUB_RESULT, DrawResults: DRAW_META } });
  const { database, importer: matches } = await importer();
  await matches.importMatches(PREVIOUS_YEAR);

  globalThis.fetch = (async (input: string | URL | Request) =>
    String(input).includes("DrawResults")
      ? new Response("Service Unavailable", { status: 503 })
      : new Response(CLUB_RESULT, { status: 200, headers: { "content-type": "text/xml" } })) as typeof fetch;
  await assert.rejects(matches.importMatches(PREVIOUS_YEAR));
  assert.equal((await getMatches(database)).matches.find((match) => match.playoff)?.playoffTitle, "Aufstiegsrunde");
});

test("importMatches: zwei gleichzeitige Importe (Knopf + Stundenjob) speichern das Jahr nur einmal", async () => {
  mockSwisstennis({ [`ic${PREVIOUS_YEAR}`]: { ClubResult: CLUB_RESULT, DrawResults: DRAW_META } });
  const { database, importer: matches } = await importer();
  await Promise.all([matches.importMatches(PREVIOUS_YEAR), matches.importMatches(PREVIOUS_YEAR), matches.importMatches(PREVIOUS_YEAR)]);
  assert.deepEqual(await matchYears(database), [{ year: PREVIOUS_YEAR, n: 2 }]);
});
