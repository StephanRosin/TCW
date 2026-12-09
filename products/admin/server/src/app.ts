/**
 * Interner Admin-Fastify-Server des TCW Spielbetriebs.
 *
 * Pflegt alle nicht direkt aus Swisstennis stammenden Daten und steuert
 * Importe/Polling. Anmeldung per Passkey (@tcw/auth); jede /api-Route nennt
 * Modul und Stufe. Hat Schreibzugriff auf die Datenbank.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import rateLimit from "@fastify/rate-limit";
import {
  adminMagicLink,
  assertSwitchedToPostgres,
  databaseHealth,
  ADMIN_SECURITY_HEADERS,
  CapacityError,
  ConflictError,
  createAgendaImporter,
  createMatchesImporter,
  createTournamentService,
  loadConfig,
  openTcwDb,
  SERVER_LOGGER_OPTIONS,
  transportFor,
  ValidationError,
  type AppConfig,
} from "@tcw/core";
import type { HealthResponse } from "@tcw/shared";
import { clientIp, installAuth, openAuthDb, purgeExpired } from "@tcw/auth";
import { registerAdminRoutes } from "./routes/admin-api.js";
import { registerPersonsRoutes } from "./routes/persons-api.js";
import { registerHelferRoutes } from "./routes/helfer-api.js";
import { startBackgroundJobs } from "./jobs.js";

const DAY_MS = 24 * 3_600_000;

export async function buildAdminApp(config: AppConfig = loadConfig()): Promise<FastifyInstance> {
  const app = Fastify({ logger: { ...SERVER_LOGGER_OPTIONS }, bodyLimit: 2 * 1024 * 1024 });
  const webDistDir = resolve(config.repoRoot, "products/admin/web/dist");
  const database = openTcwDb(config.databaseUrl);
  await assertSwitchedToPostgres(database, "ic");
  const tournamentService = createTournamentService(config, database);
  const matchesImporter = createMatchesImporter(config, database);
  const agendaImporter = createAgendaImporter(config, database);

  // Per real client: behind NPM every request comes from the proxy, one shared bucket would let anyone lock out all admins.
  await app.register(rateLimit, { max: 200, timeWindow: "1 minute", keyGenerator: (request) => clientIp(request, config.trustedProxy) });
  const mailTransport = transportFor(config.mail);
  const authDb = openAuthDb(config.databaseUrl);
  installAuth(app, authDb, {
    origin: config.adminOrigin,
    rpId: new URL(config.adminOrigin).hostname,
    rpName: "TCW Admin",
    trustedProxy: config.trustedProxy,
    // Sent directly (auth mints its own 15-minute token); without a transport the route answers 503.
    mailer: mailTransport ? { sendMagicLink: (to, link) => mailTransport.send(adminMagicLink(to, link)) } : null,
  });
  // Expired sessions, used links and old counters: nothing in them can log in any more.
  const purgeNow = (): void => {
    purgeExpired(authDb, new Date()).catch((error: Error) => app.log.error(`Admin-Anmeldung: Aufräumen fehlgeschlagen: ${error.message}`));
  };
  purgeNow(); // also at start: a process restarted daily would otherwise never reach the first interval
  const purge = setInterval(purgeNow, DAY_MS);
  purge.unref();

  app.addHook("onSend", (request, reply, payload, done) => {
    for (const [header, value] of Object.entries(ADMIN_SECURITY_HEADERS)) {
      reply.header(header, value);
    }
    // Admin data and auth answers never belong in a cache (browser or proxy). The matched route,
    // not the raw URL: "/%61pi/…" reaches an /api/ route but does not start with it.
    if ((request.routeOptions.url ?? "").startsWith("/api/")) reply.header("Cache-Control", "no-store");
    done(null, payload);
  });

  const stopJobs = startBackgroundJobs(config, database, app.log);
  app.addHook("onClose", async () => {
    clearInterval(purge);
    stopJobs();
    await Promise.all([database.destroy(), authDb.destroy()]);
  });

  app.setErrorHandler((error: Error & { statusCode?: number }, request, reply) => {
    if (error instanceof ValidationError) {
      return reply.code(400).send({ error: error.message });
    }
    if (error instanceof ConflictError) {
      // `full`: the screen may offer "Trotzdem eintragen" (overCapacity).
      return reply.code(409).send({ error: error.message, ...(error instanceof CapacityError ? { full: true } : {}) });
    }
    const status = error.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      return reply.code(status).send({ error: status === 429 ? "Zu viele Anfragen." : "Ungültige Anfrage." });
    }
    request.log.error(error);
    return reply.code(500).send({ error: "Interner Serverfehler" });
  });

  app.get("/api/health", { config: { auth: "public" } }, async (request, reply): Promise<HealthResponse> => {
    const { database: backend, error } = await databaseHealth(database);
    if (error !== undefined) {
      request.log.error(`Datenbank antwortet nicht: ${error}`);
      void reply.code(503);
    }
    return { ok: error === undefined, service: "admin", time: new Date().toISOString(), database: backend };
  });

  registerAdminRoutes(app, { database, config, tournamentService, matchesImporter, agendaImporter });
  registerPersonsRoutes(app, { database, authDb, trustedProxy: config.trustedProxy });
  registerHelferRoutes(app, { database, authDb, trustedProxy: config.trustedProxy });

  if (existsSync(webDistDir)) {
    app.register(fastifyStatic, { root: webDistDir });
    // Invite and magic links open /login#…; the SPA reads the fragment.
    app.get("/login", (_request, reply) => reply.sendFile("index.html"));
  }
  app.setNotFoundHandler((_request, reply) => {
    reply.code(404).send({ error: "Not Found" });
  });

  return app;
}
