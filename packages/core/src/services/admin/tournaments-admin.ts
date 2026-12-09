/**
 * Admin-Verwaltung der Turnierkonfiguration. Anmeldelink und Kategorien werden
 * nicht manuell gepflegt; sie ergeben sich aus der Turnier-ID bzw. Swisstennis.
 */
import { MAX_INT4, registrationUrlForId, type AdminTournament } from "@tcw/shared";
import { sql } from "kysely";
import { sqliteNow, type TcwDb } from "../../db/kysely.js";
import { runDatabaseWrite, ValidationError } from "./errors.js";

export interface TournamentInput {
  name: string;
  swisstennis_tournament_id: number;
  active?: number | boolean;
  sort_order?: number;
}

interface TournamentRow {
  id: number;
  name: string;
  swisstennis_tournament_id: number;
  registration_url: string | null;
  active: number;
  sort_order: number;
  last_imported_at: string;
  last_error: string;
}

export async function listAdminTournaments(database: TcwDb): Promise<AdminTournament[]> {
  const rows: TournamentRow[] = await database
    .selectFrom("tournaments")
    .select([
      "id", "name", "swisstennis_tournament_id", "registration_url", "active", "sort_order",
      "last_imported_at", "last_error",
    ])
    .orderBy("sort_order", "asc")
    .orderBy(sql`lower(name)`, "asc")
    .orderBy("id", "asc")
    .execute();
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    swisstennisTournamentId: row.swisstennis_tournament_id,
    registrationUrl: row.registration_url ?? registrationUrlForId(row.swisstennis_tournament_id),
    active: row.active === 1,
    sortOrder: row.sort_order,
    updatedAt: row.last_imported_at,
    lastError: row.last_error,
  }));
}

interface NormalizedTournament {
  name: string;
  swisstennisTournamentId: number;
  active: number;
  sortOrder: number;
}

function validateTournaments(items: unknown): NormalizedTournament[] {
  if (!Array.isArray(items) || items.length === 0) {
    throw new ValidationError("Mindestens ein Turnier ist erforderlich.");
  }
  const normalized = items.map((raw, index) => {
    const item = raw as Partial<TournamentInput>;
    const name = String(item.name ?? "").trim();
    if (name === "") {
      throw new ValidationError("Jedes Turnier braucht einen Namen.");
    }
    const swisstennisTournamentId = Number(item.swisstennis_tournament_id);
    if (!Number.isInteger(swisstennisTournamentId) || swisstennisTournamentId <= 0 || swisstennisTournamentId > MAX_INT4) {
      throw new ValidationError("Jedes Turnier braucht eine gültige SwissTennis Turnier-ID.");
    }
    const sortOrder = Number.isInteger(Number(item.sort_order)) ? Number(item.sort_order) : index;
    const active = Number(item.active) === 0 ? 0 : 1;
    return { name, swisstennisTournamentId, active, sortOrder };
  });

  const ids = new Set<number>();
  for (const item of normalized) {
    if (ids.has(item.swisstennisTournamentId)) {
      throw new ValidationError("SwissTennis Turnier-IDs dürfen nicht doppelt vorkommen.");
    }
    ids.add(item.swisstennisTournamentId);
  }
  return normalized;
}

/** Ersetzt die Turnierkonfiguration; verwaiste Importdaten werden entfernt. */
export async function saveTournaments(database: TcwDb, items: unknown): Promise<void> {
  const tournaments = validateTournaments(items);
  const keptIds = tournaments.map((tournament) => tournament.swisstennisTournamentId);
  const now = sqliteNow();

  await runDatabaseWrite(() =>
    database.transaction().execute(async (trx) => {
      for (const tournament of tournaments) {
        await trx
          .insertInto("tournaments")
          .values({
            name: tournament.name,
            swisstennis_tournament_id: tournament.swisstennisTournamentId,
            registration_url: registrationUrlForId(tournament.swisstennisTournamentId),
            active: tournament.active,
            sort_order: tournament.sortOrder,
            updated_at: now,
          })
          .onConflict((oc) =>
            oc.column("swisstennis_tournament_id").doUpdateSet((eb) => ({
              name: eb.ref("excluded.name"),
              registration_url: eb.ref("excluded.registration_url"),
              active: eb.ref("excluded.active"),
              sort_order: eb.ref("excluded.sort_order"),
              updated_at: now,
            })),
          )
          .execute();
      }
      for (const table of ["tournament_players", "tournament_matches", "tournament_event_extras", "tournament_events"] as const) {
        await trx.deleteFrom(table).where("tournament_id", "not in", keptIds).execute();
      }
      await trx.deleteFrom("tournaments").where("swisstennis_tournament_id", "not in", keptIds).execute();
    }),
  );
}
