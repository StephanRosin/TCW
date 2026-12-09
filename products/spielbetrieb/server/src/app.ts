/**
 * Öffentlicher Fastify-Server des TCW Spielbetriebs.
 *
 * Liefert die öffentliche API und – im Produktionsbetrieb – das gebaute
 * Frontend. Im lokalen Dev-Betrieb übernimmt der Vite-Server die UI und leitet
 * `/api`-Anfragen hierher weiter.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import { installPublicServer } from "@tcw/auth";
import { loadConfig, openTcwDb, SERVER_LOGGER_OPTIONS, type AppConfig } from "@tcw/core";
import { registerPublicCoreRoutes } from "./routes/public-api.js";
import { registerIcResultRoutes } from "./routes/ic-results.js";
import { registerWebcamRoute } from "./routes/webcam.js";
import { registerCourtsRoute } from "./routes/courts.js";

const WEB_DIST_DIR = resolve(loadConfig().repoRoot, "products/spielbetrieb/web/dist");

export async function buildPublicApp(config: AppConfig = loadConfig()): Promise<FastifyInstance> {
  const app = Fastify({ logger: { ...SERVER_LOGGER_OPTIONS } });
  const database = openTcwDb(config.databaseUrl);

  // Rate limit per visitor; the SwissTennis and GotCourts routes get the small budget.
  await installPublicServer(app, {
    database, service: "public", trustedProxy: config.trustedProxy, external: ["/api/ic/", "/api/tc/", "/api/courts"],
  });

  const interclub = registerIcResultRoutes(app, config);
  registerPublicCoreRoutes(app, database, (year) => interclub.clubResultPage(year));
  registerWebcamRoute(app, config);
  registerCourtsRoute(app, config);

  if (existsSync(WEB_DIST_DIR)) {
    app.register(fastifyStatic, { root: WEB_DIST_DIR });
  }
  // Hash-Routing: Es gibt keine Server-Routen ausser "/" und den Assets.
  // Unbekannte Pfade (DB, Skripte, Logs) liefern strikt 404 – keine SPA-Fallback-
  // Auslieferung, damit keine internen Dateien erreichbar sind.
  app.setNotFoundHandler((_request, reply) => {
    reply.code(404).send({ error: "Not Found" });
  });

  return app;
}
