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

  app.get<{ Querystring: { q?: string } }>("/api/player-matches/suggest", async (request) => ({
    items: await suggestPlayers(database, request.query.q ?? ""),
  }));
  app.get<{ Querystring: { key?: string; name?: string } }>("/api/player-matches", async (request) => {
    const key = (request.query.key ?? "").trim();
    return { player: request.query.name ?? "", matches: key === "" ? [] : await getPlayerMatches(database, key) };
  });
}
