import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { GotCourtsService } from "./service.js";

const originalFetch = globalThis.fetch;
const originalWarn = console.warn;
afterEach(() => {
  globalThis.fetch = originalFetch;
  console.warn = originalWarn;
});

const CREDENTIALS = { email: "test@example.org", password: "x", clubId: 1, timeoutMs: 1000 };

/** Ersetzt GotCourts; `loginAnswer` ist die Antwort auf den Login (immer HTTP 200). */
function mockGotCourts(loginAnswer: unknown): string[] {
  const calls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const path = new URL(String(input)).pathname;
    calls.push(path);
    if (path.endsWith("/login/web")) return Response.json(loginAnswer);
    if (path === "/user/apikey") return Response.json({ apiKey: "k" });
    if (path.endsWith("/reservation/list")) return Response.json({ response: { club: { courts: [{ id: 1, label: "Platz 1" }] } } });
    return new Response("");
  }) as typeof fetch;
  return calls;
}

test("abgelehnter Login (HTTP 200): Grund im Log, weitere Seitenaufrufe lösen keinen neuen Login aus", async () => {
  const warnings: string[] = [];
  console.warn = (text: string) => void warnings.push(text);
  const calls = mockGotCourts({ status: false, response: { error: "Du bist ein BOT." } });
  const service = new GotCourtsService(CREDENTIALS);

  assert.equal((await service.getOccupancy()).available, false);
  assert.equal((await service.getOccupancy()).available, false);
  assert.equal(calls.filter((path) => path.endsWith("/login/web")).length, 1);
  assert.deepEqual(warnings.length, 1);
  assert.match(warnings[0]!, /Login abgelehnt: Du bist ein BOT\./);
});

test("nach einem Fehler hebt der stündliche Abruf die Pause wieder auf", async () => {
  console.warn = () => undefined;
  mockGotCourts({ status: false, response: { error: "Du bist ein BOT." } });
  const service = new GotCourtsService(CREDENTIALS);
  await service.getOccupancy();

  mockGotCourts({ status: true, response: {} });
  await service.refreshToday();
  const occupancy = await service.getOccupancy();
  assert.equal(occupancy.available, true);
  assert.deepEqual(occupancy.courts, ["Platz 1"]);
});
