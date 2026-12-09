/**
 * Helferpunkte, computed at read time from registrations (no stored ledger), so corrections and
 * person merges show up at once. Rules (brief "Points"):
 * - a person earns an event's points once if any of their registrations for it is completed or not_needed;
 * - the points go to the person's Hauptteam (is_primary) in the event's season, or to no team.
 * Guests (person.kind = 'guest') never count for a team, even with a team assignment.
 */
import { sql } from "kysely";
import type { TcwDb } from "../../db/kysely.js";
import { ZONE } from "./identity.js";
import { COUNTS_AS_DONE } from "./transitions.js";

export interface EarnedPoints {
  personId: number;
  eventId: number;
  points: number;
  /** Hauptteam in the event's season; null = counts for no team. */
  teamId: number | null;
}

/** One row per person and event with earned points in the season. */
export function earnedPoints(db: TcwDb, season: number): Promise<EarnedPoints[]> {
  return db
    .selectFrom("registration")
    .innerJoin("event", "event.id", "registration.event_id")
    .innerJoin("person", "person.id", "registration.person_id")
    .leftJoin("team_assignment", (join) => join
      .onRef("team_assignment.person_id", "=", "registration.person_id")
      .onRef("team_assignment.season", "=", "event.season")
      .on("team_assignment.is_primary", "=", true)
      .on("person.kind", "=", "member"))
    .select(["registration.person_id as personId", "event.id as eventId", "event.points", "team_assignment.team_id as teamId"])
    .distinct()
    .where("event.season", "=", season)
    .where("registration.status", "in", COUNTS_AS_DONE)
    .orderBy("registration.person_id")
    .orderBy("event.id")
    .execute();
}

export interface PlannedEvent {
  personId: number;
  eventId: number;
  points: number;
}

/**
 * Forecast input: one row per person and event of the season with a registration still `registered`
 * (not on the reserve, not cancelled) on a day from today on (Europe/Zurich). Reads only columns granted
 * to tcw_helfer (0016, 0019), because the Helferpunkte page uses it too. The rule itself is prognosePunkte.
 */
export function plannedEvents(db: TcwDb, season: number, now: Date): Promise<PlannedEvent[]> {
  return db
    .selectFrom("registration")
    .innerJoin("event", "event.id", "registration.event_id")
    .innerJoin("event_day", "event_day.id", "registration.day_id")
    .select(["registration.person_id as personId", "event.id as eventId", "event.points"])
    .distinct()
    .where("event.season", "=", season)
    .where("registration.status", "=", "registered")
    .where(sql<boolean>`event_day.day >= (${now}::timestamptz AT TIME ZONE ${ZONE})::date`)
    .orderBy("registration.person_id")
    .orderBy("event.id")
    .execute()
    .then((rows) => rows.map((r) => ({ ...r, points: Number(r.points) })));
}

/** Points per Hauptteam; persons without a team are left out. Halves add up exactly in doubles. */
export function teamTotals(rows: readonly EarnedPoints[]): Map<number, number> {
  const totals = new Map<number, number>();
  for (const r of rows) if (r.teamId !== null) totals.set(r.teamId, (totals.get(r.teamId) ?? 0) + r.points);
  return totals;
}
