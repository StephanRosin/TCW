/**
 * Admin-API: CRUD für Teams, Spieler, Trainingsslots, Klassierungsänderungen
 * und Turniere sowie Aktionen (Importe, MyTennis-Update).
 *
 * Validierungs- und Konfliktfehler werden vom globalen Error-Handler in
 * passende HTTP-Statuscodes übersetzt.
 */
import type { FastifyInstance } from "fastify";
import {
  createPlayer,
  createTeam,
  deletePlayer,
  deleteRankingChange,
  deleteTeam,
  listAdminTournaments,
  listMembers,
  listPlayers,
  listRankingChanges,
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
  app.get("/api/teams", async () => ({ items: await listTeams(database) }));
  app.post("/api/teams", async (request, reply) => {
    await createTeam(database, request.body as Record<string, unknown>);
    return reply.code(201).send({ ok: true });
  });
  app.put("/api/teams/:id", async (request) => {
    await updateTeam(database, parseId((request.params as { id: string }).id, "Team-ID"), request.body as Record<string, unknown>);
    return { ok: true };
  });
  app.delete("/api/teams/:id", async (request) => {
    await deleteTeam(database, parseId((request.params as { id: string }).id, "Team-ID"));
    return { ok: true };
  });

  // ----- Spieler -----
  app.get("/api/players", async () => ({ items: await listPlayers(database) }));
  app.post("/api/players", async (request, reply) => {
    await createPlayer(database, request.body as Record<string, unknown>, timeout);
    return reply.code(201).send({ ok: true });
  });
  app.put("/api/players/:id", async (request) => {
    await updatePlayer(database, parseId((request.params as { id: string }).id, "Spieler-ID"), request.body as Record<string, unknown>, timeout);
    return { ok: true };
  });
  app.delete("/api/players/:id", async (request) => {
    await deletePlayer(database, parseId((request.params as { id: string }).id, "Spieler-ID"));
    return { ok: true };
  });

  // ----- Mitglieder-Verzeichnis -----
  app.get("/api/players/members", async (request) => {
    const q = (request.query as { q?: string }).q;
    return { items: await listMembers(database, { query: q, limit: 25 }) };
  });

  // ----- Trainingsslots -----
  app.get("/api/training-slots", async () => ({ items: await listTrainingSlots(database) }));
  app.post("/api/training-slots/bulk", async (request) => {
    const body = request.body as { items?: unknown };
    await saveTrainingGrid(database, (body.items ?? []) as never);
    return { ok: true };
  });

  // ----- Klassierungsänderungen -----
  app.get("/api/ranking-changes", async () => ({ items: await listRankingChanges(database) }));
  app.put("/api/ranking-changes/:id", async (request) => {
    await updateRankingChange(database, parseId((request.params as { id: string }).id, "Änderungs-ID"), request.body as Record<string, unknown>);
    return { ok: true };
  });
  app.delete("/api/ranking-changes/:id", async (request) => {
    await deleteRankingChange(database, parseId((request.params as { id: string }).id, "Änderungs-ID"));
    return { ok: true };
  });

  // ----- Turniere -----
  app.get("/api/tournaments", async () => ({ items: await listAdminTournaments(database) }));
  app.post("/api/tournaments", async (request) => {
    const body = request.body as { items?: unknown };
    await saveTournaments(database, body.items);
    return { ok: true };
  });
  app.post("/api/tournaments/:id/refresh", async (request) => {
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
  app.post("/api/actions/update-klassierung", async () => {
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
        klassierungJob.error = err instanceof Error ? err.message : String(err);
      })
      .finally(() => {
        klassierungJob.running = false;
        klassierungJob.finishedAt = new Date().toISOString();
      });
    return { started: true };
  });
  app.get("/api/actions/update-klassierung/status", async () => klassierungJob);
  app.post("/api/actions/import-matches", async () => {
    try {
      const count = await deps.matchesImporter.importMatches();
      return { ok: true, count };
    } catch (error) {
      if (error instanceof MatchesNotPublishedError) return { ok: true, count: 0, message: error.message };
      throw error;
    }
  });
  app.post("/api/actions/import-agenda", async () => {
    const count = await deps.agendaImporter.importAgenda();
    return { ok: true, count };
  });

  // ----- Seiten-Einstellungen (Sichtbarkeit) -----
  app.get("/api/settings", async () => getSiteSettings(database));
  app.put("/api/settings", async (request) => {
    const body = (request.body ?? {}) as { showTraining?: unknown; showMatches?: unknown };
    return updateSiteSettings(database, {
      showTraining: typeof body.showTraining === "boolean" ? body.showTraining : undefined,
      showMatches: typeof body.showMatches === "boolean" ? body.showMatches : undefined,
    });
  });
}
