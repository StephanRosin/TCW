/**
 * Ergebnis-Routen: serverseitige Swisstennis-Abfragen mit Validierung.
 *
 * Dieselben Handler bedienen Interclub (`/api/ic/*`) und Team-Challenge
 * (`/api/tc/*`) – nur der Service (Wettbewerb) unterscheidet sich.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  resolveUrlsForNames,
  type TcwDb,
  createResultsService,
  INTERCLUB,
  TEAM_CHALLENGE,
  type AppConfig,
  type ResultsService,
} from "@tcw/core";
import { queryText, type ResultType } from "@tcw/shared";

function parsePositiveInt(value: string | undefined): number | null {
  if (value === undefined || !/^\d+$/.test(value)) {
    return null;
  }
  const parsed = Number(value);
  return parsed > 0 ? parsed : null;
}

/** Saison aus ?year=; null bei ?year=a&year=b (Liste) oder NUL. */
function yearFrom(request: FastifyRequest): string | null {
  return queryText((request.query as { year?: unknown }).year);
}

function resultTypeFromQuery(value: unknown): ResultType {
  return value === "tableau" ? "tableau" : "encount";
}

function registerResultRoutes(app: FastifyInstance, basePath: string, service: ResultsService, database: TcwDb): void {
  app.get(`${basePath}/teams`, async (request, reply) => {
    const year = yearFrom(request);
    if (year === null) return reply.code(400).send({ error: "Ungültiges Jahr" });
    return await service.listTeams(year);
  });

  app.get(`${basePath}/team/:teamId`, async (request: FastifyRequest, reply: FastifyReply) => {
    const { teamId } = request.params as { teamId: string };
    const year = yearFrom(request);
    const parsedTeamId = parsePositiveInt(teamId);
    if (parsedTeamId === null) {
      return reply.code(400).send({ error: "Ungültige TeamId" });
    }
    if (year === null) return reply.code(400).send({ error: "Ungültiges Jahr" });
    return await service.getTeamResults(parsedTeamId, year);
  });

  app.get(`${basePath}/encount/:encountId`, async (request: FastifyRequest, reply: FastifyReply) => {
    const { encountId } = request.params as { encountId: string };
    const { type } = request.query as { type?: unknown };
    const year = yearFrom(request);
    const parsedEncountId = parsePositiveInt(encountId);
    if (parsedEncountId === null) {
      return reply.code(400).send({ error: "Ungültige EncountId" });
    }
    if (year === null) return reply.code(400).send({ error: "Ungültiges Jahr" });
    const detail = await service.getEncountDetail(parsedEncountId, year, resultTypeFromQuery(type));
    const names = [...detail.singles, ...detail.doubles].flatMap((match) => [...match.homeNames, ...match.awayNames]);
    return { ...detail, playerUrls: await resolveUrlsForNames(database, names) };
  });

  app.get(`${basePath}/draw`, async (request: FastifyRequest, reply: FastifyReply) => {
    const { ligueId, promotion } = request.query as { ligueId?: string; promotion?: string };
    const year = yearFrom(request);
    const parsedLigueId = parsePositiveInt(ligueId);
    if (parsedLigueId === null) {
      return reply.code(400).send({ error: "Ungültige LigueId" });
    }
    if (promotion !== "0" && promotion !== "1") {
      return reply.code(400).send({ error: "Ungültiger Promotion-Wert" });
    }
    if (year === null) return reply.code(400).send({ error: "Ungültiges Jahr" });
    return await service.getDraw(parsedLigueId, promotion === "1" ? 1 : 0, year);
  });
}

/** Registriert die Routen; gibt den Interclub-Dienst zurück, damit andere Routen seinen Cache teilen. */
export function registerIcResultRoutes(app: FastifyInstance, config: AppConfig, database: TcwDb): ResultsService {
  const interclub = createResultsService(config, INTERCLUB);
  registerResultRoutes(app, "/api/ic", interclub, database);
  registerResultRoutes(app, "/api/tc", createResultsService(config, TEAM_CHALLENGE), database);
  return interclub;
}
