import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { AppConfig } from "../config.js";
import { createResultsService } from "./results-service.js";

const CURRENT_YEAR = String(new Date().getFullYear());
const PAST_YEAR = String(new Date().getFullYear() - 1);

// Synthetische club-teams-Antwort, ein Team. Eine eröffnete, aber noch leere Saison liefert `null`.
const ONE_TEAM = { teams: [{ id: 4711, ligue: { name: { de: "2L Herren" } }, group: 1 }] };
// So meldet die API eine nicht archivierte Saison: HTTP 500, der eigentliche Status steht im Text.
const NOT_ARCHIVED = { status: 500, body: { error: "Java API error: Upstream responded with HTTP 404" } };

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

/** Ersetzt fetch: Antwort je Parameter `year` (laufende Saison: `ohne`), protokolliert die Aufrufe. */
function mockSwisstennis(bySeason: Record<string, { status?: number; body?: unknown }>): URL[] {
  const calls: URL[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    calls.push(url);
    const { status = 200, body = null } = bySeason[url.searchParams.get("year") ?? "ohne"] ?? NOT_ARCHIVED;
    return Response.json(body, { status });
  }) as typeof fetch;
  return calls;
}

function service(cacheTtlSeconds = 0) {
  return createResultsService({
    resultsCacheTtlSeconds: cacheTtlSeconds,
    swisstennisTimeoutMs: 1000,
  } as AppConfig);
}

test("listTeams: laufendes Jahr nach dem Saisonwechsel kommt aus der Jahresabfrage", async () => {
  const calls = mockSwisstennis({
    [CURRENT_YEAR]: { body: ONE_TEAM },
    ohne: { body: null },
  });
  const { items } = await service().listTeams(CURRENT_YEAR);
  assert.deepEqual(items.map((team) => team.teamId), [4711]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.pathname, "/interclub/club-teams");
  assert.equal(calls[0]?.searchParams.get("year"), CURRENT_YEAR);
});

test("listTeams: laufende Saison noch nicht archiviert (404) → Abfrage ohne Jahr", async () => {
  const calls = mockSwisstennis({ ohne: { body: ONE_TEAM } });
  const { items } = await service().listTeams(CURRENT_YEAR);
  assert.deepEqual(items.map((team) => team.teamId), [4711]);
  assert.equal(calls.length, 2);
  assert.equal(calls[1]?.searchParams.has("year"), false);
});

test("listTeams: in der Saison kostet ein Cache-Treffer keinen weiteren 404", async () => {
  const calls = mockSwisstennis({ ohne: { body: ONE_TEAM } });
  const cached = service(3600);
  await cached.listTeams(CURRENT_YEAR);
  await cached.listTeams(CURRENT_YEAR);
  assert.equal(calls.length, 2);
});

test("listTeams: Vorjahr ohne Daten (404) fällt nicht auf die laufende Saison zurück", async () => {
  const calls = mockSwisstennis({ ohne: { body: ONE_TEAM } });
  await assert.rejects(service().listTeams(PAST_YEAR), /HTTP 404/);
  assert.equal(calls.length, 1);
});

test("listTeams: Serverfehler der Jahresabfrage bricht ab statt eine andere Saison zu zeigen", async () => {
  const calls = mockSwisstennis({
    [CURRENT_YEAR]: { status: 500 },
    ohne: { body: ONE_TEAM },
  });
  await assert.rejects(service().listTeams(CURRENT_YEAR), /HTTP 500/);
  assert.equal(calls.length, 1);
});

test("listTeams: Ausfall in der Saison liefert die zuletzt geladenen Daten statt eines Fehlers", async () => {
  mockSwisstennis({ ohne: { body: ONE_TEAM } });
  const stale = service(0); // TTL 0: jeder Aufruf fragt neu, der Cache dient nur noch als Rückfall
  await stale.listTeams(CURRENT_YEAR);
  mockSwisstennis({ [CURRENT_YEAR]: { status: 503 }, ohne: { status: 503 } });
  const { items } = await stale.listTeams(CURRENT_YEAR);
  assert.deepEqual(items.map((team) => team.teamId), [4711]);
});

test("clubResultPage: Link folgt der Saison-Adresse – Vorjahr, nach und vor dem Saisonwechsel", async () => {
  const page = (year = ""): string => `https://www.mytennis.ch/de/interclub/vereinsergebnisse?clubId=1298${year}`;

  // Vorjahr: immer archiviert, kein Abruf nötig.
  const none = mockSwisstennis({});
  assert.equal(await service().clubResultPage(PAST_YEAR), page(`&year=${PAST_YEAR}`));
  assert.equal(none.length, 0);

  // Nach dem Saisonwechsel (Dezember): laufendes Jahr ist schon archiviert.
  mockSwisstennis({ [CURRENT_YEAR]: { body: null }, ohne: { body: null } });
  assert.equal(await service().clubResultPage(CURRENT_YEAR), page(`&year=${CURRENT_YEAR}`));

  // In der Saison: noch nicht archiviert (404) → laufende Saison ohne Jahr; ebenso wenn SwissTennis nicht erreichbar ist.
  mockSwisstennis({ ohne: { body: null } });
  assert.equal(await service().clubResultPage(CURRENT_YEAR), page());
  mockSwisstennis({ [CURRENT_YEAR]: { status: 503 } });
  assert.equal(await service().clubResultPage(CURRENT_YEAR), page());
});

test("clubResultPage: bekannter Link kommt sofort, auch wenn SwissTennis danach hängt", async () => {
  const results = service(0); // TTL 0: jeder Aufruf gilt als abgelaufen und frischt im Hintergrund auf
  mockSwisstennis({ [CURRENT_YEAR]: { body: null } });
  const first = await results.clubResultPage(CURRENT_YEAR);

  globalThis.fetch = (() => new Promise<Response>(() => undefined)) as typeof fetch; // hängt für immer
  const started = Date.now();
  assert.equal(await results.clubResultPage(CURRENT_YEAR), first);
  assert.ok(Date.now() - started < 100);
});

test("getTeamResults: ohne Vereinsresultate fehlt nur die Uhrzeit, eine unbekannte Id ist ein Fehler", async () => {
  const originalWarn = console.warn;
  const warnings: string[] = [];
  console.warn = (text: string) => void warnings.push(text);
  try {
    const team = { subtitle: { de: "2L Herren" }, results: [{ date: "02.05", encounterId: 1 }] };
    globalThis.fetch = (async (input: string | URL | Request) =>
      String(input).includes("club-results") ? new Response("", { status: 503 }) : Response.json(team)) as typeof fetch;
    assert.equal((await service().getTeamResults(4711, PAST_YEAR)).matches[0]?.date, "02.05");
    assert.match(warnings.join(), /Uhrzeiten nicht abrufbar/);
  } finally {
    console.warn = originalWarn;
  }

  mockSwisstennis({ [PAST_YEAR]: { body: null } });
  await assert.rejects(service().getTeamResults(1, PAST_YEAR), /kennt den Eintrag nicht/);
});
