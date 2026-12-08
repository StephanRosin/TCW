import type { FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import type { Kysely } from "kysely";
import { databaseHealth, PUBLIC_SECURITY_HEADERS } from "@tcw/core";
import { publicRateLimit } from "./client-ip.js";

/**
 * The common base of the public apps (Spielbetrieb, Waidcup): per-visitor rate limit on /api/,
 * security headers, error replies without internals, closing the database and /api/health.
 * Must run before the routes, so the global rate-limit hook applies to them.
 */
export async function installPublicServer<S>(
  app: FastifyInstance,
  options: { database: Kysely<S>; service: string; trustedProxy: string; requestsPerMinute: number },
): Promise<void> {
  const { database, service } = options;
  await app.register(rateLimit, publicRateLimit(options.trustedProxy, options.requestsPerMinute));

  app.addHook("onSend", async (_request, reply, payload) => {
    for (const [header, value] of Object.entries(PUBLIC_SECURITY_HEADERS)) reply.header(header, value);
    return payload;
  });

  // Client errors (e.g. 429) pass through; server errors without internal details (integration URLs etc.).
  app.setErrorHandler((error: { statusCode?: number }, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      return reply.code(status).send({ error: status === 429 ? "Zu viele Anfragen." : "Ungültige Anfrage." });
    }
    request.log.error(error);
    return reply.code(500).send({ error: "Interner Serverfehler" });
  });

  app.addHook("onClose", async () => {
    await database.destroy();
  });

  app.get("/api/health", async (request, reply) => {
    const { database: backend, error } = await databaseHealth(database);
    if (error !== undefined) {
      request.log.error(`Datenbank antwortet nicht: ${error}`);
      void reply.code(503);
    }
    return { ok: error === undefined, service, time: new Date().toISOString(), database: backend };
  });
}
