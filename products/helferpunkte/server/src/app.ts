/**
 * Zwei Fastify-Instanzen im selben Prozess:
 * - öffentlich (tcwhelfer.sterostxc.ch): nur die Auswertung, ohne Namen;
 * - Admin (nur Heimnetz, kein Proxy-Host): Einsätze sehen, Saison, Regeln und Einzel ändern.
 *   Anlässe und Einsätze pflegt der TCW-Admin (Helfer), C8b.
 * Der Admin hat keine eigene Anmeldung; von aussen schützt ihn die Basic-Auth der
 * Access-List im Reverse-Proxy (tcwhelfer-admin.sterostxc.ch), im Heimnetz nichts.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import { clientIp } from "@tcw/auth";
import { databaseHealth } from "@tcw/core";
import { auswerten, MAX_INT4 } from "@tcw/shared";
import { gleicheAb } from "./abgleich.js";
import { EingabeFehler, ladeDaten, speichereKonfiguration, type HelferDb, type Konfiguration } from "./db.js";

export const WEB_DIST_DIR = resolve(import.meta.dirname, "../../web/dist");

const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
};

const LOGGER = { redact: { paths: ["req.remoteAddress", "req.remotePort"], remove: true } };
/**
 * Pro Besucher und Minute, Dateien inbegriffen (rund zehn pro Seite); bremst nur Missbrauch. Die
 * öffentliche Seite ist grosszügig, im Club-WLAN teilen sich viele eine Adresse.
 */
const ANFRAGEN_PRO_MINUTE = { oeffentlich: 1200, admin: 300 };
/**
 * Von aussen kommt alles über den Reverse-Proxy; ohne dessen X-Real-IP teilten sich alle Besucher
 * ein Limit. Vertraut wird nur dieser einen Adresse (wie Spielbetrieb und Helfer-Anmeldung), nicht
 * dem ganzen Heimnetz: sonst koennte jeder im LAN mit X-Forwarded-For ein fremdes Limit waehlen.
 */
const VERTRAUTER_PROXY = process.env.TRUSTED_PROXY?.trim() ?? "";

const KONFIG_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["saison", "regeln", "teams"],
  properties: {
    saison: { type: "string", minLength: 1, maxLength: 20 },
    regeln: {
      type: "object",
      additionalProperties: false,
      required: ["basisZiel", "basisEinzel", "beteiligungProzent"],
      properties: {
        basisZiel: { type: "number", exclusiveMinimum: 0, maximum: 1000 },
        basisEinzel: { type: "integer", minimum: 1, maximum: 20 },
        beteiligungProzent: { type: "integer", minimum: 0, maximum: 100 },
      },
    },
    teams: {
      type: "array",
      maxItems: 100,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "einzel"],
        properties: { id: { type: "integer", minimum: 1, maximum: MAX_INT4 }, einzel: { type: "integer", minimum: 1, maximum: 20 } },
      },
    },
  },
} as const;

async function basisApp(db: HelferDb, anfragenProMinute: number): Promise<FastifyInstance> {
  const app = Fastify({ logger: LOGGER });
  // Vor allen Routen registrieren, sonst gilt das globale Limit für sie nicht.
  await app.register(rateLimit, {
    max: anfragenProMinute,
    timeWindow: "1 minute",
    keyGenerator: (request) => clientIp(request, VERTRAUTER_PROXY),
  });
  app.addHook("onSend", (request, reply, payload, done) => {
    for (const [header, value] of Object.entries(SECURITY_HEADERS)) reply.header(header, value);
    // Admin-Daten (Einsaetze mit Namen) gehoeren in keinen Cache. Die gefundene Route, nicht die rohe URL:
    // "/%61pi/…" erreicht eine /api/-Route, beginnt aber nicht damit.
    if ((request.routeOptions.url ?? "").startsWith("/api/admin/")) reply.header("Cache-Control", "no-store");
    done(null, payload);
  });
  app.setErrorHandler((error: Error & { statusCode?: number }, request, reply) => {
    if (error instanceof EingabeFehler) return reply.code(400).send({ error: error.message });
    const status = error.statusCode ?? 500;
    if (status >= 400 && status < 500) return reply.code(status).send({ error: `Ungültige Anfrage: ${error.message}` });
    request.log.error(error);
    return reply.code(500).send({ error: "Interner Serverfehler" });
  });
  app.get("/api/health", async (request, reply) => {
    const { database, error } = await databaseHealth(db);
    if (error !== undefined) {
      request.log.error(`Datenbank antwortet nicht: ${error}`);
      void reply.code(503);
    }
    return { ok: error === undefined, database };
  });
  return app;
}

export async function buildPublicApp(db: HelferDb): Promise<FastifyInstance> {
  const app = await basisApp(db, ANFRAGEN_PRO_MINUTE.oeffentlich);
  app.get("/api/auswertung", async () => auswerten(await ladeDaten(db)));
  if (existsSync(WEB_DIST_DIR)) app.register(fastifyStatic, { root: WEB_DIST_DIR });
  // Kein SPA-Fallback: /admin gibt es öffentlich nicht.
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: "Nicht gefunden" }));
  return app;
}

export async function buildAdminApp(db: HelferDb): Promise<FastifyInstance> {
  const app = await basisApp(db, ANFRAGEN_PRO_MINUTE.admin);
  app.get("/api/auswertung", async () => auswerten(await ladeDaten(db)));
  app.get("/api/admin/daten", () => ladeDaten(db));
  app.put<{ Body: Konfiguration }>("/api/admin/konfiguration", { schema: { body: KONFIG_SCHEMA } }, async (request) => {
    await speichereKonfiguration(db, request.body);
    return ladeDaten(db);
  });
  app.post("/api/admin/abgleich", async () => {
    await gleicheAb(db);
    return ladeDaten(db);
  });
  if (existsSync(WEB_DIST_DIR)) {
    app.register(fastifyStatic, { root: WEB_DIST_DIR });
    const indexHtml = readFileSync(resolve(WEB_DIST_DIR, "index.html"), "utf8");
    app.get("/admin", (_request, reply) => reply.type("text/html").send(indexHtml));
  }
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: "Nicht gefunden" }));
  return app;
}
