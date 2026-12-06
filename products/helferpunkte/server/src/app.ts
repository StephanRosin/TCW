/**
 * Zwei Fastify-Instanzen im selben Prozess:
 * - öffentlich (tcwhelfer.sterostxc.ch): nur die Auswertung, ohne Namen;
 * - Admin (nur Heimnetz, kein Proxy-Host): Daten lesen und ändern.
 * Der Admin hat keine eigene Anmeldung; von aussen schützt ihn die Basic-Auth der
 * Access-List im Reverse-Proxy (tcwhelfer-admin.sterostxc.ch), im Heimnetz nichts.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import { databaseHealth } from "@tcw/core";
import { auswerten } from "@tcw/shared";
import { gleicheAb } from "./abgleich.js";
import { EingabeFehler, ladeDaten, loeschePerson, speichereKonfiguration, speicherePerson, type HelferDb, type Konfiguration, type PersonEingabe } from "./db.js";

export const WEB_DIST_DIR = resolve(import.meta.dirname, "../../web/dist");

const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
};

const LOGGER = { redact: { paths: ["req.remoteAddress", "req.remotePort"], remove: true } };
/** Eine Seite lädt rund zehn Dateien; das Limit bremst nur Missbrauch. */
const ANFRAGEN_PRO_MINUTE = 300;
/**
 * Von aussen kommt alles über den Reverse-Proxy; ohne trustProxy teilten sich alle Besucher
 * ein Limit. Vertraut wird nur privaten Adressen (Proxy-Container, Heimnetz).
 */
const VERTRAUTE_PROXYS = ["127.0.0.1", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"];

const ID_PARAMS = {
  type: "object",
  required: ["id"],
  properties: { id: { type: "integer", minimum: 1, maximum: 2_147_483_647 } },
} as const;

const PERSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["nachname", "vorname", "eventIds"],
  properties: {
    nachname: { type: "string", minLength: 1, maxLength: 100 },
    vorname: { type: "string", maxLength: 100 },
    eventIds: { type: "array", maxItems: 100, items: { type: "integer" } },
  },
} as const;

const NAME = { type: "string", minLength: 1, maxLength: 100 } as const;
const KONFIG_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["saison", "regeln", "events", "teams"],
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
    events: {
      type: "array",
      maxItems: 100,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "datum", "punkte"],
        properties: { id: { type: "integer" }, name: NAME, datum: { type: "string", maxLength: 50 }, punkte: { type: "number", minimum: 0, maximum: 100 } },
      },
    },
    teams: {
      type: "array",
      maxItems: 100,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "einzel"],
        properties: { id: { type: "integer" }, einzel: { type: "integer", minimum: 1, maximum: 20 } },
      },
    },
  },
} as const;

async function basisApp(db: HelferDb): Promise<FastifyInstance> {
  const app = Fastify({ logger: LOGGER, trustProxy: VERTRAUTE_PROXYS });
  // Vor allen Routen registrieren, sonst gilt das globale Limit für sie nicht.
  await app.register(rateLimit, { max: ANFRAGEN_PRO_MINUTE, timeWindow: "1 minute" });
  app.addHook("onSend", (_request, reply, payload, done) => {
    for (const [header, value] of Object.entries(SECURITY_HEADERS)) reply.header(header, value);
    done(null, payload);
  });
  app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, request, reply) => {
    if (error instanceof EingabeFehler) return reply.code(400).send({ error: error.message });
    // 23503: foreign_key_violation in PostgreSQL
    if (error.code === "SQLITE_CONSTRAINT_FOREIGNKEY" || error.code === "23503") {
      return reply.code(400).send({ error: "Das Event gibt es nicht mehr. Seite neu laden." });
    }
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
  const app = await basisApp(db);
  app.get("/api/auswertung", async () => auswerten(await ladeDaten(db)));
  if (existsSync(WEB_DIST_DIR)) app.register(fastifyStatic, { root: WEB_DIST_DIR });
  // Kein SPA-Fallback: /admin gibt es öffentlich nicht.
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: "Nicht gefunden" }));
  return app;
}

/** Neue Personen haben nie ein Team; IC-Spieler kommen aus dem Abgleich. */
export async function buildAdminApp(db: HelferDb): Promise<FastifyInstance> {
  const app = await basisApp(db);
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
  app.post<{ Body: PersonEingabe }>("/api/admin/personen", { schema: { body: PERSON_SCHEMA } }, async (request) => ({
    id: await speicherePerson(db, null, request.body),
  }));
  app.put<{ Params: { id: number }; Body: PersonEingabe }>(
    "/api/admin/personen/:id",
    { schema: { params: ID_PARAMS, body: PERSON_SCHEMA } },
    async (request) => ({ id: await speicherePerson(db, request.params.id, request.body) }),
  );
  app.delete<{ Params: { id: number } }>("/api/admin/personen/:id", { schema: { params: ID_PARAMS } }, async (request, reply) => {
    if (!(await loeschePerson(db, request.params.id))) return reply.code(404).send({ error: "Person nicht gefunden" });
    return { ok: true };
  });

  if (existsSync(WEB_DIST_DIR)) {
    app.register(fastifyStatic, { root: WEB_DIST_DIR });
    const indexHtml = readFileSync(resolve(WEB_DIST_DIR, "index.html"), "utf8");
    app.get("/admin", (_request, reply) => reply.type("text/html").send(indexHtml));
  }
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: "Nicht gefunden" }));
  return app;
}
