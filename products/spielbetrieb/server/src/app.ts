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
import { registerStartRoutes } from "./routes/start.js";
import { registerHelferpunkte } from "./routes/helferpunkte.js";


export async function buildPublicApp(config: AppConfig = loadConfig()): Promise<FastifyInstance> {
  const app = Fastify({ logger: { ...SERVER_LOGGER_OPTIONS } });
  const webDistDir = resolve(config.repoRoot, "products/spielbetrieb/web/dist");
  const database = openTcwDb(config.databaseUrl);

  // Rate limit per visitor; the SwissTennis and GotCourts routes get the small budget.
  await installPublicServer(app, {
    database, service: "public", trustedProxy: config.trustedProxy, external: ["/api/ic/", "/api/tc/", "/api/courts"],
  });

  const interclub = registerIcResultRoutes(app, config, database);
  registerPublicCoreRoutes(app, database, (year) => interclub.clubResultPage(year));
  registerWebcamRoute(app, config);
  registerCourtsRoute(app, config);
  registerStartRoutes(app, config, database);
  registerHelferpunkte(app);

  if (existsSync(webDistDir)) {
    app.register(fastifyStatic, { root: webDistDir });
  }
  // Hash-Routing: Es gibt keine Server-Routen ausser "/" und den Assets.
  // Unbekannte Pfade (DB, Skripte, Logs) liefern strikt 404 – keine SPA-Fallback-
  // Auslieferung, damit keine internen Dateien erreichbar sind.
  app.setNotFoundHandler((_request, reply) => {
    reply.code(404).send({ error: "Not Found" });
  });

  return app;
}
