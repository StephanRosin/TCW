/**
 * Read models of the member app (C5): the event list with counts, "Meine Einsätze", "Mein Team".
 * Privacy (brief): members never see who else signed up, only counts; their own entries are marked.
 * Names appear only in the admin. Direct mode only; collect mode (Waidcup) comes in C6.
 */
import { sql } from "kysely";
import { STANDARD_REGELN, einzelFuerTeam, teamZiel, zielBeteiligte } from "@tcw/shared";
import type { TcwDb } from "../../db/kysely.js";
import { buildTeamTitle } from "../teams-service.js";
import { earnedPoints, teamTotals } from "./points.js";
import { COUNTS_AS_DONE, OCCUPYING } from "./transitions.js";
import { urgentEventIds } from "./urgent.js";
import { ZONE } from "./identity.js";

export interface MemberShift {
  id: number;
  label: string;
  starts: string;
  ends: string;
  min: number;
  max: number;
  taken: number;
  waitlist: number;
  /** Sign-up possible now: not started, event not closed. */
  open: boolean;
  /** The device's own persons in this shift (registered or on the reserve). */
  mine: { personId: number; status: string }[];
}

export interface MemberEvent {
  id: number;
  name: string;
  points: number;
  mode: string;
  urgent: boolean;
  days: { id: number; day: string; shifts: MemberShift[] }[];
}

const hhmm = (t: string): string => t.slice(0, 5);

/** Visible events with a day from today on (Zurich), in date order; past days are left out. */
export async function listMemberEvents(db: TcwDb, input: { personIds: number[]; now: Date }): Promise<MemberEvent[]> {
  const rows = await db.selectFrom("shift")
    .innerJoin("event_day", "event_day.id", "shift.day_id")
    .innerJoin("event", "event.id", "event_day.event_id")
    .select([
      "event.id as eventId", "event.name", "event.points", "event.mode",
      "event_day.id as dayId", "event_day.day",
      "shift.id", "shift.label", "shift.starts", "shift.ends", "shift.min", "shift.max",
      sql<number>`(SELECT count(*) FROM helfer.registration r WHERE r.shift_id = shift.id AND r.status IN (${sql.join(OCCUPYING)}))::int`.as("taken"),
      sql<number>`(SELECT count(*) FROM helfer.registration r WHERE r.shift_id = shift.id AND r.status = 'waitlisted')::int`.as("waitlist"),
      sql<boolean>`(event_day.day + shift.starts) AT TIME ZONE ${ZONE} > ${input.now}
        AND (event.signups_close_at IS NULL OR event.signups_close_at > ${input.now})`.as("open"),
    ])
    .where("event.visible", "=", true)
    .where(sql<boolean>`event_day.day >= (${input.now}::timestamptz AT TIME ZONE ${ZONE})::date`)
    .orderBy("event_day.day").orderBy("shift.starts").orderBy("shift.id")
    .execute();
  const mine = input.personIds.length === 0 ? [] : await db.selectFrom("registration")
    .select(["shift_id", "person_id", "status"])
    .where("person_id", "in", input.personIds).where("status", "in", ["registered", "waitlisted"]).where("shift_id", "is not", null)
    .execute();
  const urgent = new Set(await urgentEventIds(db, input.now));

  const events = new Map<number, MemberEvent>();
  for (const r of rows) {
    let event = events.get(r.eventId);
    if (!event) {
      event = { id: r.eventId, name: r.name, points: Number(r.points), mode: r.mode, urgent: urgent.has(r.eventId), days: [] };
      events.set(r.eventId, event);
    }
    let day = event.days.find((d) => d.id === r.dayId);
    if (!day) {
      day = { id: r.dayId, day: r.day, shifts: [] };
      event.days.push(day);
    }
    day.shifts.push({
      id: r.id, label: r.label, starts: hhmm(r.starts), ends: hhmm(r.ends), min: r.min, max: r.max, taken: r.taken, waitlist: r.waitlist, open: r.open,
      mine: mine.filter((m) => m.shift_id === r.id).map((m) => ({ personId: m.person_id, status: m.status })),
    });
  }
  return [...events.values()];
}

export interface MemberRegistration {
  id: number;
  personId: number;
  event: string;
  points: number;
  day: string;
  /** Null in collect mode until the shift is assigned ("Einteilung folgt"). */
  shift: { label: string; starts: string; ends: string } | null;
  status: string;
  /** 1 = next to move up; only on the reserve. */
  waitlistPosition: number | null;
  /** "Austragen" (or "Von der Reserve nehmen") still possible. */
  cancellable: boolean;
}

/** Upcoming registrations (any season), then the past ones of the season, newest first. */
export async function memberRegistrations(db: TcwDb, input: { personIds: number[]; season: number; now: Date }): Promise<MemberRegistration[]> {
  if (input.personIds.length === 0) return [];
  const start = sql`(event_day.day + coalesce(shift.starts, time '00:00')) AT TIME ZONE ${ZONE}`;
  const rows = await db.selectFrom("registration")
    .innerJoin("event", "event.id", "registration.event_id")
    .innerJoin("event_day", "event_day.id", "registration.day_id")
    .leftJoin("shift", "shift.id", "registration.shift_id")
    .select([
      "registration.id", "registration.person_id", "registration.status", "event.name", "event.points", "event_day.day",
      "shift.label", "shift.starts", "shift.ends",
      sql<boolean>`${start} > ${input.now}`.as("ahead"),
      sql<boolean>`CASE registration.status
        WHEN 'registered' THEN ${start} - make_interval(hours => event.cancel_cutoff_hours) > ${input.now}
        WHEN 'waitlisted' THEN ${start} > ${input.now}
        ELSE false END`.as("cancellable"),
      sql<number | null>`CASE WHEN registration.status = 'waitlisted' THEN (SELECT count(*) FROM helfer.registration w
        WHERE w.status = 'waitlisted' AND w.waitlisted_at <= registration.waitlisted_at AND w.id <> registration.id
          AND (w.shift_id = registration.shift_id OR (registration.shift_id IS NULL AND w.shift_id IS NULL AND w.day_id = registration.day_id))
        )::int + 1 END`.as("position"),
    ])
    .where("registration.person_id", "in", input.personIds)
    .where((eb) => eb.or([eb("event.season", "=", input.season), sql<boolean>`${start} > ${input.now}`]))
    .where("registration.status", "!=", "cancelled")
    .orderBy("event_day.day").orderBy("shift.starts").orderBy("registration.id")
    .execute();
  const toItem = (r: (typeof rows)[number]): MemberRegistration => ({
    id: r.id, personId: r.person_id, event: r.name, points: Number(r.points), day: r.day,
    shift: r.label && r.starts && r.ends ? { label: r.label, starts: hhmm(r.starts), ends: hhmm(r.ends) } : null,
    status: r.status, waitlistPosition: r.position, cancellable: r.cancellable,
  });
  const upcoming = rows.filter((r) => r.ahead).map(toItem);
  const past = rows.filter((r) => !r.ahead).map(toItem).reverse();
  return [...upcoming, ...past];
}

/** Confirmed points of a person in the season (each event once). */
export async function personPoints(db: TcwDb, personId: number, season: number): Promise<number> {
  const rows = await db.selectFrom("registration").innerJoin("event", "event.id", "registration.event_id")
    .select(["event.id", "event.points"]).distinct()
    .where("registration.person_id", "=", personId).where("event.season", "=", season).where("registration.status", "in", COUNTS_AS_DONE)
    .execute();
  return rows.reduce((sum, r) => sum + Number(r.points), 0);
}

export interface MemberTeam {
  name: string;
  points: number;
  target: number;
  players: number;
  involved: number;
  involvedTarget: number;
}

/** The person's Hauptteam with its Helferpunkte progress; null for guests and persons without a team. */
export async function memberTeam(db: TcwDb, personId: number, season: number): Promise<MemberTeam | null> {
  const team = await db.selectFrom("team_assignment").innerJoin("team", "team.id", "team_assignment.team_id")
    .innerJoin("person", "person.id", "team_assignment.person_id")
    .select(["team.id", "team.gender", "team.category", "team.liga"])
    .where("team_assignment.person_id", "=", personId).where("team_assignment.season", "=", season)
    .where("team_assignment.is_primary", "=", true).where("person.kind", "=", "member").executeTakeFirst();
  if (!team) return null;
  let einzel: number;
  try {
    // shortcut: the standard singles count per team; the Helferpunkte admin's own count moves into core in C8.
    einzel = einzelFuerTeam(team.gender, team.category);
  } catch {
    return null;
  }
  const players = await db.selectFrom("team_assignment").innerJoin("person", "person.id", "team_assignment.person_id")
    .select("person.id").where("team_assignment.team_id", "=", team.id).where("team_assignment.season", "=", season)
    .where("team_assignment.is_primary", "=", true).where("person.kind", "=", "member").where("person.active", "=", true).execute();
  // Same persons as `players`: an inactive member's points no longer count for the team.
  const active = new Set(players.map((p) => p.id));
  const earned = (await earnedPoints(db, season)).filter((e) => e.teamId === team.id && active.has(e.personId));
  return {
    name: buildTeamTitle(team.gender, team.category, team.liga),
    points: teamTotals(earned).get(team.id) ?? 0,
    target: teamZiel(einzel, STANDARD_REGELN),
    players: players.length,
    involved: new Set(earned.map((e) => e.personId)).size,
    involvedTarget: zielBeteiligte(players.length, STANDARD_REGELN),
  };
}
