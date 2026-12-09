/**
 * Öffentliche API-Routen: Kerndaten aus der Datenbank.
 *
 * Ergebnisse (IC) und Turniere werden in eigenen Routen-Modulen ergänzt.
 */
import type { FastifyInstance } from "fastify";
import {
  getMatches,
  getPlayerMatches,
  getPublicAgenda,
  getPublicTeams,
  getPublicTournaments,
  getRankingChanges,
  getSiteSettings,
  getTickerMatches,
  getTrainingPlan,
  suggestPlayers,
  type TcwDb,
} from "@tcw/core";
import { queryText } from "@tcw/shared";

export function registerPublicCoreRoutes(
  app: FastifyInstance,
  database: TcwDb,
  clubResultPage: (year: string) => Promise<string>,
): void {
  app.get("/api/teams", async () => getPublicTeams(database));
  app.get("/api/training-slots", async () => getTrainingPlan(database));
  app.get("/api/ranking-changes", async () => getRankingChanges(database));
  app.get("/api/matches", async () => {
    const matches = await getMatches(database);
    return { ...matches, swisstennisUrl: await clubResultPage(matches.year) };
  });
  app.get("/api/tournaments", async () => getPublicTournaments(database));
  app.get("/api/agenda", async () => getPublicAgenda(database));
  app.get("/api/ticker", async () => ({ matches: await getTickerMatches(database) }));
  app.get("/api/settings", async () => getSiteSettings(database));

  app.get<{ Querystring: { q?: unknown } }>("/api/player-matches/suggest", async (request, reply) => {
    const q = queryText(request.query.q);
    if (q === null) return reply.code(400).send({ error: "Ungültige Anfrage." });
    return { items: await suggestPlayers(database, q) };
  });
  app.get<{ Querystring: { key?: unknown; name?: unknown } }>("/api/player-matches", async (request, reply) => {
    const key = queryText(request.query.key)?.trim();
    const player = queryText(request.query.name);
    if (key === undefined || player === null) return reply.code(400).send({ error: "Ungültige Anfrage." });
    return { player, matches: key === "" ? [] : await getPlayerMatches(database, key) };
  });
}
