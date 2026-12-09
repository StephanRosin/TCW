/**
 * Admin-API: CRUD für Teams, Spieler, Trainingsslots, Klassierungsänderungen
 * und Turniere sowie Aktionen (Importe, MyTennis-Update).
 *
 * Validierungs- und Konfliktfehler werden vom globalen Error-Handler in
 * passende HTTP-Statuscodes übersetzt.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { queryText } from "@tcw/shared";
import {
  createPlayer,
  createTeam,
  deletePlayer,
  deleteRankingChange,
  deleteTeam,
  listAdminTournaments,
  listMembers,
  listPlayers,
  listRankingPlayers,
  listTeams,
  listTrainingSlots,
  getSiteSettings,
  updateSiteSettings,
  saveTournaments,
  saveTrainingGrid,
  updatePlayer,
  updateRankingChange,
  updateTeam,
  updateKlassierungenFromMyTennis,
  ValidationError,
  type AgendaImporter,
  type AppConfig,
  type MatchesImporter,
  type TcwDb,
  type TournamentService,
  MatchesNotPublishedError,
} from "@tcw/core";

interface AdminDependencies {
  database: TcwDb;
  config: AppConfig;
  tournamentService: TournamentService;
  matchesImporter: MatchesImporter;
  agendaImporter: AgendaImporter;
}

function parseId(value: string, label: string): number {
  // Upper bound: PostgreSQL integer; larger ids cannot exist and would fail with a 500 there.
  if (!/^\d+$/.test(value) || Number(value) > 2_147_483_647) {
    throw new ValidationError(`Ungültige ${label}.`);
  }
  return Number(value);
}

/** JSON-Body als Objekt; `null`, Listen oder Zahlen sind eine ungueltige Anfrage, kein TypeError (500). */
function objectBody(request: FastifyRequest): Record<string, unknown> {
  const body = request.body;
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new ValidationError("Ungültige Anfrage.");
  return body as Record<string, unknown>;
}

interface KlassierungJob {
  running: boolean;
  processed: number;
  total: number;
  updated: number;
  unchanged: number;
  skipped: number;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
}

const KLASSIERUNG_DELAY_MS = 5000; // ~48 Min über ~571 Spieler; schont MyTennis

export function registerAdminRoutes(app: FastifyInstance, deps: AdminDependencies): void {
  // The IC admin tabs are module "ic_teams"; reading never changes anything (GET skips the Origin check).
  const read = { config: { auth: { module: "ic_teams", level: "read" } } } as const;
  const write = { config: { auth: { module: "ic_teams", level: "write" } } } as const;
  const { database, config } = deps;
  const timeout = config.swisstennisTimeoutMs;

  let klassierungJob: KlassierungJob = {
    running: false,
    processed: 0,
    total: 0,
    updated: 0,
    unchanged: 0,
    skipped: 0,
    startedAt: null,
    finishedAt: null,
    error: null,
  };

  // ----- Teams -----
  app.get("/api/teams", read, async () => ({ items: await listTeams(database) }));
  app.post("/api/teams", write, async (request, reply) => {
    await createTeam(database, objectBody(request));
    return reply.code(201).send({ ok: true });
  });
  app.put("/api/teams/:id", write, async (request) => {
    await updateTeam(database, parseId((request.params as { id: string }).id, "Team-ID"), objectBody(request));
    return { ok: true };
  });
  app.delete("/api/teams/:id", write, async (request) => {
    await deleteTeam(database, parseId((request.params as { id: string }).id, "Team-ID"));
    return { ok: true };
  });

  // ----- Spieler -----
  app.get("/api/players", read, async () => ({ items: await listPlayers(database) }));
  app.post("/api/players", write, async (request, reply) => {
    await createPlayer(database, objectBody(request), timeout);
    return reply.code(201).send({ ok: true });
  });
  app.put("/api/players/:id", write, async (request) => {
    await updatePlayer(database, parseId((request.params as { id: string }).id, "Spieler-ID"), objectBody(request), timeout);
    return { ok: true };
  });
  app.delete("/api/players/:id", write, async (request) => {
    await deletePlayer(database, parseId((request.params as { id: string }).id, "Spieler-ID"));
    return { ok: true };
  });

  // ----- Mitglieder-Verzeichnis -----
  app.get("/api/players/members", read, async (request) => {
    const q = queryText((request.query as { q?: unknown }).q);
    if (q === null) throw new ValidationError("Ungültige Suche.");
    return { items: await listMembers(database, { query: q, limit: 25 }) };
  });

  // ----- Trainingsslots -----
  app.get("/api/training-slots", read, async () => ({ items: await listTrainingSlots(database) }));
  app.post("/api/training-slots/bulk", write, async (request) => {
    const body = objectBody(request);
    await saveTrainingGrid(database, (body.items ?? []) as never);
    return { ok: true };
  });

  // ----- Klassierungsänderungen -----
  app.get("/api/ranking-changes", read, async () => ({ items: await listRankingPlayers(database) }));
  app.put("/api/ranking-changes/:id", write, async (request) => {
    await updateRankingChange(database, parseId((request.params as { id: string }).id, "Änderungs-ID"), objectBody(request));
    return { ok: true };
  });
  app.delete("/api/ranking-changes/:id", write, async (request) => {
    await deleteRankingChange(database, parseId((request.params as { id: string }).id, "Änderungs-ID"));
    return { ok: true };
  });

  // ----- Turniere -----
  app.get("/api/tournaments", read, async () => ({ items: await listAdminTournaments(database) }));
  app.post("/api/tournaments", write, async (request) => {
    const body = objectBody(request);
    await saveTournaments(database, body.items);
    return { ok: true };
  });
  app.post("/api/tournaments/:id/refresh", write, async (request) => {
    const tournamentId = parseId((request.params as { id: string }).id, "Turnier-ID");
    const tournamentConfig = (await listAdminTournaments(database)).find(
      (tournament) => tournament.swisstennisTournamentId === tournamentId,
    );
    if (!tournamentConfig) {
      throw new ValidationError("Turnier nicht gefunden.");
    }
    const result = await deps.tournamentService.refresh(
      {
        id: tournamentConfig.id,
        name: tournamentConfig.name,
        swisstennisTournamentId: tournamentConfig.swisstennisTournamentId,
        registrationUrl: tournamentConfig.registrationUrl,
        active: tournamentConfig.active,
        sortOrder: tournamentConfig.sortOrder,
      },
      { resolvePlayerUrls: true },
    );
    return { ok: true, result };
  });

  // ----- Aktionen -----
  app.post("/api/actions/update-klassierung", write, () => {
    if (klassierungJob.running) {
      return { started: false, alreadyRunning: true };
    }
    klassierungJob = {
      running: true,
      processed: 0,
      total: 0,
      updated: 0,
      unchanged: 0,
      skipped: 0,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
    };
    // Fire-and-forget: NICHT awaiten, damit die Anfrage sofort zurückkommt.
    updateKlassierungenFromMyTennis(database, timeout, {
      delayMs: KLASSIERUNG_DELAY_MS,
      onProgress: (processed, total) => {
        klassierungJob.processed = processed;
        klassierungJob.total = total;
      },
    })
      .then((summary) => {
        klassierungJob.updated = summary.updated;
        klassierungJob.unchanged = summary.unchanged;
        klassierungJob.skipped = summary.skipped;
      })
      .catch((err) => {
        app.log.error({ err }, "Klassierungs-Update fehlgeschlagen.");
        klassierungJob.error = err instanceof Error ? err.message : String(err);
      })
      .finally(() => {
        klassierungJob.running = false;
        klassierungJob.finishedAt = new Date().toISOString();
      });
    return { started: true };
  });
  app.get("/api/actions/update-klassierung/status", read, () => klassierungJob);
  app.post("/api/actions/import-matches", write, async () => {
    try {
      const count = await deps.matchesImporter.importMatches();
      return { ok: true, count };
    } catch (error) {
      if (error instanceof MatchesNotPublishedError) return { ok: true, count: 0, message: error.message };
      throw error;
    }
  });
  app.post("/api/actions/import-agenda", write, async () => {
    const count = await deps.agendaImporter.importAgenda();
    return { ok: true, count };
  });

  // ----- Seiten-Einstellungen (Sichtbarkeit) -----
  app.get("/api/settings", read, () => getSiteSettings(database));
  app.put("/api/settings", write, (request) => {
    const body = (request.body ?? {}) as { showTraining?: unknown; showMatches?: unknown };
    return updateSiteSettings(database, {
      showTraining: typeof body.showTraining === "boolean" ? body.showTraining : undefined,
      showMatches: typeof body.showMatches === "boolean" ? body.showMatches : undefined,
    });
  });
}
