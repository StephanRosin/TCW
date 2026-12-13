import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import { registerHelferpunkte } from "./helferpunkte.js";

test("Die Teamwertung lädt nur den öffentlichen Endpunkt und bündelt gleichzeitige Anfragen", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  const result = { saison: "2027", events: [], teams: [], regeln: {} };
  const upstream = t.mock.method(globalThis, "fetch", async () => Response.json(result));
  registerHelferpunkte(app);
  const get = () => app.inject({ method: "GET", url: "/api/helferpunkte" });
  const responses = await Promise.all([get(), get()]);
  for (const response of responses) assert.deepEqual(response.json(), result);
  assert.equal(upstream.mock.callCount(), 1);
  assert.equal(upstream.mock.calls[0]?.arguments[0], "https://tcwhelfer.sterostxc.ch/api/auswertung");
});

test("Ungültige Auswertungen bleiben nicht im Cache", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  const upstream = t.mock.method(globalThis, "fetch", async () => Response.json({}));
  registerHelferpunkte(app);
  assert.equal((await app.inject("/api/helferpunkte")).statusCode, 502);
  assert.equal((await app.inject("/api/helferpunkte")).statusCode, 502);
  assert.equal(upstream.mock.callCount(), 2);
});
