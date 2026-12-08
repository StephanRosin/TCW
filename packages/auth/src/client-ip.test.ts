import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import { publicRateLimit } from "./client-ip.js";

const PROXY = "192.0.2.10";

test("public rate limit: one budget per visitor behind the proxy, files not counted", async () => {
  const app = Fastify();
  await app.register(rateLimit, publicRateLimit(PROXY, ["/api/ext"], { read: 2, write: 1 }));
  app.get("/api/x", async () => "ok");
  app.get("/photo.jpg", async () => "img");
  app.post("/api/x", async () => "saved");
  app.get("/api/ext", async () => "fetched");
  const hit = (url: string, visitor: string, peer = PROXY) =>
    app.inject({ url, remoteAddress: peer, headers: { "x-real-ip": visitor } }).then((r) => r.statusCode);

  assert.deepEqual([await hit("/api/x", "203.0.113.1"), await hit("/api/x", "203.0.113.1"), await hit("/api/x", "203.0.113.1")], [200, 200, 429]);
  assert.equal(await hit("/api/x", "203.0.113.2"), 200, "another visitor has their own budget");
  assert.equal(await hit("/photo.jpg", "203.0.113.1"), 200, "files are not counted");
  assert.equal(await hit("/%61pi/x", "203.0.113.1"), 429, "an encoded /api/ path is counted too");
  // Writes and external lookups share a smaller budget of their own, apart from reading.
  const post = (visitor: string) =>
    app.inject({ method: "POST", url: "/api/x", remoteAddress: PROXY, headers: { "x-real-ip": visitor } }).then((r) => r.statusCode);
  assert.deepEqual([await post("203.0.113.1"), await hit("/api/ext", "203.0.113.1")], [200, 429]);
  // A fresh visitor: an external route counts against the small budget, not against reading.
  assert.deepEqual([await hit("/api/ext", "203.0.113.3"), await hit("/api/ext", "203.0.113.3")], [200, 429]);
  assert.equal(await hit("/api/x", "203.0.113.3"), 200, "the read budget is untouched by it");
  // A header from anyone but the proxy is ignored: the sender is limited by its own address.
  assert.equal(await hit("/api/x", "203.0.113.9", "198.51.100.7"), 200);
  assert.equal(await hit("/api/x", "203.0.113.8", "198.51.100.7"), 200);
  assert.equal(await hit("/api/x", "203.0.113.7", "198.51.100.7"), 429);
  await app.close();
});
