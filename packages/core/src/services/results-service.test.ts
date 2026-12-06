import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { AppConfig } from "../config.js";
import { createResultsService } from "./results-service.js";

const CURRENT_YEAR = String(new Date().getFullYear());
const PAST_YEAR = String(new Date().getFullYear() - 1);

// Synthetische EntryPage in der Swisstennis-Struktur, ein Team.
const ENTRY_PAGE_WITH_TEAM = `<?xml version="1.0" standalone="yes"?>
<I2cm><Mitglied><icTeamSet>
  <IcTeam class="IcTeam" teamId="4711">
    <icLigue><IcLigue class="IcLigue" ligueId="1"><lgName>2L Herren</lgName></IcLigue></icLigue>
  </IcTeam>
</icTeamSet></Mitglied></I2cm>`;

// So antwortet `/ic/`, sobald die nächste Saison eröffnet, aber noch leer ist.
const ENTRY_PAGE_EMPTY = `<?xml version="1.0" standalone="yes"?><I2cm><Today day="6" month="11" year="2026"/></I2cm>`;

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

/** Ersetzt fetch: Antwort je Servlet-Segment (`ic`, `ic2026`, …), protokolliert die Aufrufe. */
function mockSwisstennis(bySegment: Record<string, { status: number; body?: string }>): string[] {
  const calls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const segment = new URL(url).pathname.split("/")[1] ?? "";
    const answer = bySegment[segment] ?? { status: 404 };
    return new Response(answer.body ?? "Not Found", {
      status: answer.status,
      headers: { "content-type": "text/xml;charset=utf-8" },
    });
  }) as typeof fetch;
  return calls;
}

function service(cacheTtlSeconds = 0) {
  return createResultsService({
    resultsCacheTtlSeconds: cacheTtlSeconds,
    swisstennisTimeoutMs: 1000,
  } as AppConfig);
}

test("listTeams: laufendes Jahr nach dem Saisonwechsel kommt aus dem Jahrespfad", async () => {
  const calls = mockSwisstennis({
    [`ic${CURRENT_YEAR}`]: { status: 200, body: ENTRY_PAGE_WITH_TEAM },
    ic: { status: 200, body: ENTRY_PAGE_EMPTY },
  });
  const { items } = await service().listTeams(CURRENT_YEAR);
  assert.deepEqual(items.map((team) => team.teamId), [4711]);
  assert.equal(calls.length, 1);
  assert.match(calls[0] ?? "", new RegExp(`/ic${CURRENT_YEAR}/servlet/EntryPage`));
});

test("listTeams: laufende Saison noch nicht archiviert (404) → Pfad ohne Jahr", async () => {
  const calls = mockSwisstennis({ ic: { status: 200, body: ENTRY_PAGE_WITH_TEAM } });
  const { items } = await service().listTeams(CURRENT_YEAR);
  assert.deepEqual(items.map((team) => team.teamId), [4711]);
  assert.equal(calls.length, 2);
  assert.match(calls[1] ?? "", /\/ic\/servlet\/EntryPage/);
});

test("listTeams: in der Saison kostet ein Cache-Treffer keinen weiteren 404", async () => {
  const calls = mockSwisstennis({ ic: { status: 200, body: ENTRY_PAGE_WITH_TEAM } });
  const cached = service(3600);
  await cached.listTeams(CURRENT_YEAR);
  await cached.listTeams(CURRENT_YEAR);
  assert.equal(calls.length, 2);
});

test("listTeams: Vorjahr ohne Daten (404) fällt nicht auf die laufende Saison zurück", async () => {
  const calls = mockSwisstennis({ ic: { status: 200, body: ENTRY_PAGE_WITH_TEAM } });
  await assert.rejects(service().listTeams(PAST_YEAR), /HTTP 404/);
  assert.equal(calls.length, 1);
});

test("listTeams: Serverfehler im Jahrespfad bricht ab statt eine andere Saison zu zeigen", async () => {
  const calls = mockSwisstennis({
    [`ic${CURRENT_YEAR}`]: { status: 500 },
    ic: { status: 200, body: ENTRY_PAGE_WITH_TEAM },
  });
  await assert.rejects(service().listTeams(CURRENT_YEAR), /HTTP 500/);
  assert.equal(calls.length, 1);
});

test("listTeams: Ausfall in der Saison liefert die zuletzt geladenen Daten statt eines Fehlers", async () => {
  mockSwisstennis({ ic: { status: 200, body: ENTRY_PAGE_WITH_TEAM } });
  const stale = service(0); // TTL 0: jeder Aufruf fragt neu, der Cache dient nur noch als Rückfall
  await stale.listTeams(CURRENT_YEAR);
  mockSwisstennis({ [`ic${CURRENT_YEAR}`]: { status: 503 }, ic: { status: 503 } });
  const { items } = await stale.listTeams(CURRENT_YEAR);
  assert.deepEqual(items.map((team) => team.teamId), [4711]);
});

test("clubResultPage: Link folgt der Saison-Adresse – Vorjahr, nach und vor dem Saisonwechsel", async () => {
  const page = (segment: string): string =>
    `https://comp.swisstennis.ch/${segment}/servlet/ClubResult?ClubName=1298&Lang=de`;

  // Vorjahr: immer archiviert, kein Abruf nötig.
  const none = mockSwisstennis({});
  assert.equal(await service().clubResultPage(PAST_YEAR), page(`ic${PAST_YEAR}`));
  assert.equal(none.length, 0);

  // Nach dem Saisonwechsel (Dezember): laufendes Jahr liegt schon im Jahrespfad.
  mockSwisstennis({ [`ic${CURRENT_YEAR}`]: { status: 200, body: ENTRY_PAGE_EMPTY }, ic: { status: 200, body: ENTRY_PAGE_EMPTY } });
  assert.equal(await service().clubResultPage(CURRENT_YEAR), page(`ic${CURRENT_YEAR}`));

  // In der Saison: Jahrespfad 404 → laufende Saison ohne Jahr; ebenso wenn SwissTennis nicht erreichbar ist.
  mockSwisstennis({ ic: { status: 200, body: ENTRY_PAGE_EMPTY } });
  assert.equal(await service().clubResultPage(CURRENT_YEAR), page("ic"));
  mockSwisstennis({ [`ic${CURRENT_YEAR}`]: { status: 503 } });
  assert.equal(await service().clubResultPage(CURRENT_YEAR), page("ic"));
});

test("clubResultPage: bekannter Link kommt sofort, auch wenn SwissTennis danach hängt", async () => {
  const results = service(0); // TTL 0: jeder Aufruf gilt als abgelaufen und frischt im Hintergrund auf
  mockSwisstennis({ [`ic${CURRENT_YEAR}`]: { status: 200, body: ENTRY_PAGE_EMPTY } });
  const first = await results.clubResultPage(CURRENT_YEAR);

  globalThis.fetch = (() => new Promise<Response>(() => undefined)) as typeof fetch; // hängt für immer
  const started = Date.now();
  assert.equal(await results.clubResultPage(CURRENT_YEAR), first);
  assert.ok(Date.now() - started < 100);
});
