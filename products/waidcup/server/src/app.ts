/**
 * Waidcup-Server: eigenständige, rein lesende Website für das Waidcup-Turnier.
 *
 * Liest dieselbe PostgreSQL-Datenbank wie der Spielbetriebs-Server (schreibt nur Zahlungen,
 * Check-ins und den Order of Play; der Turnier-Import läuft im Admin-Prozess) und liefert die API sowie
 * – im Produktionsbetrieb – das gebaute Waidcup-Frontend aus.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import { installPublicServer } from "@tcw/auth";
import {
  assertSwitchedToPostgres,
  getWaidcupBrackets,
  getWaidcupLive,
  getWaidcupMatches,
  getWaidcupOrderOfPlay,
  getWaidcupResults,
  getWaidcupPlayerUrls,
  getWebcamFrame,
  loadConfig,
  openTcwDb,
  readWaidcupGallery,
  SERVER_LOGGER_OPTIONS,
  type AppConfig,
} from "@tcw/core";
import { registerWaidcupAdmin } from "./admin.js";

const WEB_DIST_DIR = resolve(loadConfig().repoRoot, "products/waidcup/web/dist");
const GALLERY_CACHE_MS = 60_000;

/** Merkt sich das Ergebnis für `ttlMs`, damit jeder Aufruf nicht die Platte liest. */
function cached<T>(read: () => T, ttlMs: number): () => T {
  let value: T | null = null;
  let readAt = 0;
  return () => {
    const now = Date.now();
    if (value === null || now - readAt > ttlMs) {
      value = read();
      readAt = now;
    }
    return value;
  };
}

export async function buildWaidcupApp(config: AppConfig = loadConfig()): Promise<FastifyInstance> {
  const app = Fastify({ logger: { ...SERVER_LOGGER_OPTIONS } });
  const database = openTcwDb(config.databaseUrl);
  // Waidcup writes payments, check-ins and the order of play.
  await assertSwitchedToPostgres(database, "ic");
  const tournamentId = config.waidcupTournamentId;

  // Only /api/ counts: a gallery day view requests several hundred tiles.
  await installPublicServer(app, { database, service: "waidcup", trustedProxy: config.trustedProxy, requestsPerMinute: 200 });

  app.get("/api/waidcup/brackets", async () => ({
    events: await getWaidcupBrackets(database, tournamentId),
    playerUrls: await getWaidcupPlayerUrls(database, tournamentId),
  }));
  app.get("/api/waidcup/matches", async () => ({
    matches: await getWaidcupMatches(database, tournamentId),
    playerUrls: await getWaidcupPlayerUrls(database, tournamentId),
  }));
  app.get("/api/waidcup/live", async () => getWaidcupLive(database, tournamentId));
  app.get("/api/waidcup/order-of-play", async () => ({
    today: await getWaidcupOrderOfPlay(database, tournamentId, new Date(), 0),
    tomorrow: await getWaidcupOrderOfPlay(database, tournamentId, new Date(), 1),
    playerUrls: await getWaidcupPlayerUrls(database, tournamentId),
    // Ist alles gespielt, tritt die Siegerübersicht an die Stelle des Spielplans.
    results: await getWaidcupResults(database, tournamentId),
  }));
  // Fotogalerie: Verzeichnis-Scan, kurz gepuffert (ein neuer Jahrgang ist nach
  // spätestens einer Minute sichtbar, ohne Neustart). Eigenes Limit, weil die
  // Route – anders als die übrigen – auf die Platte zugreift.
  const gallery = cached(() => readWaidcupGallery(config.waidcupGalleryDir), GALLERY_CACHE_MS);
  app.get(
    "/api/waidcup/gallery",
    { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async () => gallery(),
  );

  // Login-geschützte Adminseite (Order-of-Play-Refresh + Bezahlt-Tracking).
  registerWaidcupAdmin(app, config, database);

  // Webcam: gleiches Standbild wie die Spielbetriebsseite, aus dem vom Admin
  // gepflegten Cache (kein Kamera-Abruf pro Client).
  app.get("/api/webcam", async (_request, reply) => {
    const frame = await getWebcamFrame(config);
    if (!frame) {
      return reply.code(502).send({ error: "Webcam nicht erreichbar." });
    }
    return reply
      .header("Content-Type", frame.contentType)
      .header("Cache-Control", "no-store")
      .send(frame.body);
  });

  if (existsSync(WEB_DIST_DIR)) {
    app.register(fastifyStatic, { root: WEB_DIST_DIR });
  }
  // Galeriebilder liegen ausserhalb des Repos; unveränderliche Dateinamen je
  // Jahrgang, daher lange cachebar.
  if (existsSync(config.waidcupGalleryDir)) {
    app.register(fastifyStatic, {
      root: resolve(config.waidcupGalleryDir),
      prefix: "/gallery/",
      decorateReply: false,
      cacheControl: true,
      maxAge: "30d",
      index: false,
      list: false,
    });
  }
  // Hash-Routing: keine Server-Routen ausser "/" und den Assets; unbekannte
  // Pfade liefern strikt 404 (keine internen Dateien erreichbar).
  app.setNotFoundHandler((_request, reply) => {
    reply.code(404).send({ error: "Not Found" });
  });

  return app;
}
