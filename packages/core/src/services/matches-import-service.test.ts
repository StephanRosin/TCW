import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { AppConfig } from "../config.js";
import { openDatabase } from "../db/connection.js";
import { createMatchesImporter } from "./matches-import-service.js";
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

function importer() {
  const database = openDatabase({ filePath: ":memory:" });
  const config = { swisstennisTimeoutMs: 1000 } as AppConfig;
  return { database, importer: createMatchesImporter(config, database) };
}

test("importMatches: nach dem Saisonwechsel kommen Termine und Playoff-Daten aus dem Jahrespfad", async () => {
  const calls = mockSwisstennis({
    [`ic${CURRENT_YEAR}`]: { ClubResult: CLUB_RESULT, DrawResults: DRAW_META },
    ic: { ClubResult: EMPTY_SEASON, DrawResults: EMPTY_SEASON },
  });
  const { database, importer: matches } = importer();

  assert.equal(await matches.importMatches(CURRENT_YEAR), 2);
  assert.ok(calls.every((path) => path.startsWith(`/ic${CURRENT_YEAR}/`)), calls.join(", "));
  const playoff = getMatches(database).matches.find((match) => match.playoff);
  assert.equal(playoff?.playoffType, "promotion");
  assert.equal(playoff?.playoffTitle, "Aufstiegsrunde");
});

test("importMatches: laufende Saison noch nicht archiviert (404) → Pfad ohne Jahr", async () => {
  const calls = mockSwisstennis({ ic: { ClubResult: CLUB_RESULT, DrawResults: DRAW_META } });
  const { database, importer: matches } = importer();

  assert.equal(await matches.importMatches(CURRENT_YEAR), 2);
  assert.ok(calls.some((path) => path.startsWith("/ic/servlet/ClubResult")));
  assert.equal(getMatches(database).matches.find((match) => match.playoff)?.playoffLigueId, 17);
});
