import type { FastifyInstance } from "fastify";
import type { HelferAuswertung } from "@tcw/shared";

const PUBLIC_SCOREBOARD = "https://tcwhelfer.sterostxc.ch/api/auswertung";
const TIMEOUT_MS = 5_000;
const CACHE_MS = 60_000;

// Nur die öffentliche Teamwertung. Der Spielbetrieb braucht keine zusätzlichen Datenbankrechte.
async function loadStandings(): Promise<HelferAuswertung> {
  const response = await fetch(PUBLIC_SCOREBOARD, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Helferpunkte HTTP ${response.status}`);
  const data = await response.json() as HelferAuswertung;
  if (!Array.isArray(data?.teams) || !Array.isArray(data.events) || !data.regeln || !data.saison) {
    throw new Error("Unvollständige Helferpunkte-Auswertung");
  }
  return data;
}

export function registerHelferpunkte(app: FastifyInstance): void {
  let cache: { until: number; data: Promise<HelferAuswertung> } | undefined;
  app.get("/api/helferpunkte", async (request, reply) => {
    if (!cache || cache.until <= Date.now()) {
      cache = { until: Date.now() + CACHE_MS, data: loadStandings() };
    }
    try {
      return await cache.data;
    } catch (error) {
      cache = undefined;
      request.log.warn({ err: error }, "Helferpunkte nicht verfügbar");
      return reply.code(502).send({ error: "Helferpunkte nicht verfügbar." });
    }
  });
}
