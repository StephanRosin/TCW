/**
 * One-off move of the Helferpunkte season (C8a, decision D8): its events and Einsätze become helper events
 * with `completed` registrations, so points are computed from one source. Decisions (Stephan, 7 Dec 2026):
 * the teams get exactly today's totals (season row + Hauptteam assignments copied from Helferpunkte), and
 * helpers without a person are matched by name or created. The caller runs it inside a transaction and
 * commits only when `parity` holds for every team.
 */
import { sql } from "kysely";
import { auswerten, playerNameKey, type HelferDaten, type HelferRegeln, STANDARD_REGELN } from "@tcw/shared";
import type { TcwDb } from "../../db/kysely.js";
import { ValidationError } from "../admin/errors.js";
import { COUNTS_AS_DONE } from "./transitions.js";
import { plannedEvents } from "./points.js";

type Trx = TcwDb;

interface OldEvent { id: number; name: string; datum: string; punkte: number }
interface OldTeam { id: number; name: string; einzel: number; captain: string | null; extern_id: number | null }
interface OldPerson { id: number; vorname: string; nachname: string; team_id: number | null; spieler_id: number | null }

export interface TeamParity { teamId: number; name: string; old: [number, number, number]; new: [number, number, number] }
export interface HelferpunkteImportReport {
  season: number;
  events: number;
  days: number;
  registrations: number;
  teamAssignments: number;
  personsById: number;
  personsByName: number;
  personsCreated: number;
  /** Helferpunkte person ids whose name matches several persons; the import refuses while there are any. */
  ambiguous: number[];
  /** Per team: [punkte, spieler, beteiligte], before and after. */
  parity: TeamParity[];
  ok: boolean;
}

/** "13.6." → [13.6.], "11./12.7." → [11.7., 12.7.], "17.–26.7." → every day from 17 to 26 July. */
export function daysOf(datum: string, season: number): string[] {
  const m = /^(\d{1,2})\.(?:([/–-])(\d{1,2})\.)?(\d{1,2})\.$/.exec(datum.trim());
  if (!m) throw new ValidationError(`Unbekanntes Datum in Helferpunkte: "${datum}"`);
  const [, first, sep, second, month] = m;
  const from = Number(first);
  const to = second === undefined ? from : Number(second);
  if (sep !== undefined && to <= from) throw new ValidationError(`Unbekanntes Datum in Helferpunkte: "${datum}"`);
  const days = sep === "/" ? [from, to] : Array.from({ length: to - from + 1 }, (_, i) => from + i);
  if (days.length === 0 || days.length > 31) throw new ValidationError(`Unbekanntes Datum in Helferpunkte: "${datum}"`);
  return days.map((d) => {
    const iso = `${season}-${month!.padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    if (Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) || new Date(`${iso}T00:00:00Z`).getUTCDate() !== d) {
      throw new ValidationError(`Unbekanntes Datum in Helferpunkte: "${datum}"`);
    }
    return iso;
  });
}

async function oldData(trx: Trx): Promise<HelferDaten & { raw: { events: OldEvent[]; teams: OldTeam[]; persons: OldPerson[]; einsaetze: { person_id: number; event_id: number }[] } }> {
  const setting = async (key: string) =>
    (await sql<{ wert: string }>`SELECT wert FROM helferpunkte.einstellungen WHERE schluessel = ${key}`.execute(trx)).rows[0]?.wert;
  const regelnRaw = await setting("regeln");
  const regeln: HelferRegeln = regelnRaw ? (JSON.parse(regelnRaw) as HelferRegeln) : STANDARD_REGELN;
  const events = (await sql<OldEvent>`SELECT id, name, datum, punkte FROM helferpunkte.events ORDER BY sortierung, id`.execute(trx)).rows;
  const teams = (await sql<OldTeam>`SELECT id, name, einzel, captain, extern_id FROM helferpunkte.teams ORDER BY sortierung, id`.execute(trx)).rows;
  const persons = (await sql<OldPerson>`SELECT id, vorname, nachname, team_id, spieler_id FROM helferpunkte.personen ORDER BY id`.execute(trx)).rows;
  const einsaetze = (await sql<{ person_id: number; event_id: number }>`SELECT person_id, event_id FROM helferpunkte.einsaetze ORDER BY person_id, event_id`.execute(trx)).rows;
  return {
    saison: (await setting("saison")) ?? "",
    regeln,
    events: events.map((e) => ({ id: e.id, name: e.name, datum: e.datum, punkte: Number(e.punkte) })),
    teams: teams.map((t) => ({ id: t.id, name: t.name, einzel: t.einzel, captain: t.captain })),
    personen: persons.map((p) => ({
      id: p.id, nachname: p.nachname, vorname: p.vorname, teamId: p.team_id, spielerId: p.spieler_id, teamVerloren: false,
      eventIds: einsaetze.filter((e) => e.person_id === p.id).map((e) => e.event_id),
    })),
    abgleich: null,
    raw: { events, teams, persons, einsaetze },
  };
}

/** The page's short date, the inverse of daysOf: "13.6.", "11./12.7.", "17.–26.7." (or "30.6.–2.7."). */
export function datumOf(days: readonly string[]): string {
  const dm = (iso: string) => ({ d: Number(iso.slice(8, 10)), m: Number(iso.slice(5, 7)) });
  const first = dm(days[0]!);
  const last = dm(days.at(-1)!);
  if (days.length === 1) return `${first.d}.${first.m}.`;
  if (first.m !== last.m) return `${first.d}.${first.m}.–${last.d}.${last.m}.`;
  return days.length === 2 ? `${first.d}./${last.d}.${last.m}.` : `${first.d}.–${last.d}.${last.m}.`;
}

/** The same evaluation input, built from core and helfer for one season (what the page will read in C8b). */
export async function helferDatenFromCore(trx: TcwDb, season: number, base: Pick<HelferDaten, "saison" | "regeln" | "teams">, externToTeam: Map<number, number>, now: Date): Promise<HelferDaten> {
  const events = await trx.selectFrom("event").innerJoin("event_day", "event_day.event_id", "event.id")
    .select(["event.id", "event.name", "event.points", sql<string>`min(event_day.day)::text`.as("first"),
      sql<string[]>`array_agg(event_day.day::text ORDER BY event_day.day)`.as("days")])
    .where("event.season", "=", season)
    // A hidden event counts once someone helped (imported seasons); a hidden draft stays off the page.
    .where((eb) => eb.or([eb("event.visible", "=", true), eb.exists(eb.selectFrom("registration as r").select(sql<number>`1`.as("one"))
      .whereRef("r.event_id", "=", "event.id").where("r.status", "in", COUNTS_AS_DONE))]))
    .groupBy(["event.id", "event.name", "event.points"]).orderBy("first").orderBy("event.id").execute();
  const roster = await trx.selectFrom("team_assignment").innerJoin("person", "person.id", "team_assignment.person_id")
    .select(["person.id", "person.name", "team_assignment.team_id"])
    .where("team_assignment.season", "=", season).where("team_assignment.is_primary", "=", true).execute();
  const done = await trx.selectFrom("registration").innerJoin("event", "event.id", "registration.event_id")
    .select(["registration.person_id", "registration.event_id"]).distinct()
    .where("event.season", "=", season).where("registration.status", "in", COUNTS_AS_DONE).execute();
  // Helpers without a Hauptteam (guests, parents) count for no team but show in the admin list.
  const onRoster = new Set(roster.map((r) => r.id));
  const others = [...new Set(done.map((d) => d.person_id).filter((id) => !onRoster.has(id)))];
  const otherNames = others.length === 0 ? [] : await trx.selectFrom("person").select(["id", "name"]).where("id", "in", others).execute();
  const eventIdsOf = (personId: number) => done.filter((d) => d.person_id === personId).map((d) => d.event_id);
  const planned = await plannedEvents(trx, season, now);
  const plannedIdsOf = (personId: number) => planned.filter((p) => p.personId === personId).map((p) => p.eventId);
  return {
    ...base,
    events: events.map((e) => ({ id: e.id, name: e.name, datum: datumOf(e.days), tage: e.days, punkte: Number(e.points) })),
    personen: [
      ...roster.map((r) => ({ id: r.id, nachname: r.name, vorname: "", spielerId: r.id, teamVerloren: false, teamId: externToTeam.get(r.team_id) ?? null, eventIds: eventIdsOf(r.id), geplantIds: plannedIdsOf(r.id) })),
      ...otherNames.map((p) => ({ id: p.id, nachname: p.name, vorname: "", spielerId: null, teamVerloren: false, teamId: null, eventIds: eventIdsOf(p.id) })),
    ],
    abgleich: null,
  };
}

/**
 * Everything the Helferpunkte page evaluates: its season, rules and teams (schema helferpunkte) plus the
 * helper data of that season. The page (tcw_helfer) and "Meine Einsätze" (tcw_member) both load it here, so
 * both show the same numbers. Reads only what 0016/0019 grant to both logins.
 */
export async function helferpunkteDaten(db: TcwDb, now: Date): Promise<HelferDaten> {
  const settings = (await sql<{ schluessel: string; wert: string }>`SELECT schluessel, wert FROM helferpunkte.wertung_einstellungen`.execute(db)).rows;
  const setting = (key: string) => settings.find((s) => s.schluessel === key)?.wert;
  const regelnRaw = setting("regeln");
  const regeln: HelferRegeln = regelnRaw ? (JSON.parse(regelnRaw) as HelferRegeln) : STANDARD_REGELN;
  const saison = setting("saison") ?? String(now.getFullYear());
  const rows = (await sql<{ id: number; name: string; einzel: number; captain: string | null; extern_id: number | null }>`
    SELECT id, name, einzel, captain, extern_id FROM helferpunkte.teams ORDER BY sortierung, id`.execute(db)).rows;
  const teams = rows.map(({ extern_id: _, ...team }) => team);
  const externToTeam = new Map(rows.filter((t) => t.extern_id !== null).map((t) => [t.extern_id!, t.id]));
  const base = { saison, regeln, teams };
  // A season that is not a year (tests, drafts) has no helper data.
  if (!/^\d{4}$/.test(saison)) return { ...base, events: [], personen: [], abgleich: null };
  return helferDatenFromCore(db, Number(saison), base, externToTeam, now);
}

export async function importHelferpunkte(trx: Trx, input: { season: number; now: Date }): Promise<HelferpunkteImportReport> {
  const { season, now } = input;
  const old = await oldData(trx);
  if (old.saison !== String(season)) throw new ValidationError(`Helferpunkte führt die Saison ${old.saison}, nicht ${season}.`);
  if (await trx.selectFrom("event").select("id").where("season", "=", season).executeTakeFirst()) {
    throw new ValidationError(`Für ${season} gibt es schon Helfer-Anlässe: der Import lief schon oder wurde ersetzt.`);
  }
  if (await trx.selectFrom("team_assignment").select("id").where("season", "=", season).executeTakeFirst()) {
    throw new ValidationError(`Für ${season} gibt es schon Teamzuordnungen.`);
  }
  await sql`INSERT INTO core.season (year, is_current) VALUES (${season}, false) ON CONFLICT (year) DO NOTHING`.execute(trx);

  // Persons: the stored player id is the person id; otherwise one person with the same name key, else a new one.
  const people = await trx.selectFrom("person").select(["id", "name"]).execute();
  const byKey = new Map<string, number[]>();
  for (const p of people) {
    const key = playerNameKey(p.name);
    if (key !== "") byKey.set(key, [...(byKey.get(key) ?? []), p.id]);
  }
  const ids = new Set(people.map((p) => p.id));
  const personOf = new Map<number, number>();
  const report = { personsById: 0, personsByName: 0, personsCreated: 0, ambiguous: [] as number[] };
  for (const p of old.raw.persons) {
    if (!old.raw.einsaetze.some((e) => e.person_id === p.id) && p.team_id === null) continue;
    if (p.spieler_id !== null && ids.has(p.spieler_id)) {
      personOf.set(p.id, p.spieler_id);
      report.personsById++;
      continue;
    }
    const name = `${p.vorname} ${p.nachname}`.trim();
    const matches = byKey.get(playerNameKey(name)) ?? [];
    if (matches.length > 1) {
      report.ambiguous.push(p.id);
    } else if (matches.length === 1) {
      personOf.set(p.id, matches[0]!);
      report.personsByName++;
    } else {
      const { id } = await trx.insertInto("person").values({ name }).returning("id").executeTakeFirstOrThrow();
      personOf.set(p.id, id);
      report.personsCreated++;
    }
  }
  if (report.ambiguous.length > 0) {
    return { season, events: 0, days: 0, registrations: 0, teamAssignments: 0, ...report, parity: [], ok: false };
  }

  // Hauptteam per person as the Helferpunkte page counts it today.
  const externOf = new Map(old.raw.teams.map((t) => [t.id, t.extern_id]));
  let teamAssignments = 0;
  const assigned = new Set<number>();
  for (const p of old.raw.persons) {
    const team = p.team_id === null ? null : externOf.get(p.team_id) ?? null;
    const person = personOf.get(p.id);
    // Two Helferpunkte entries of one person: the first team wins (one Hauptteam per season).
    if (team === null || person === undefined || assigned.has(person)) continue;
    assigned.add(person);
    await trx.insertInto("team_assignment").values({ person_id: person, team_id: team, season, is_primary: true }).execute();
    teamAssignments++;
  }

  // Events as closed, hidden past events in collect mode (no shifts needed; "Helfer eintragen" adds by day);
  // Einsätze as "Ganzer Tag" on the first day.
  let days = 0;
  let registrations = 0;
  for (const e of old.raw.events) {
    const dates = daysOf(e.datum, season);
    if (!Number.isInteger(Number(e.punkte) * 2)) throw new ValidationError(`Punkte von "${e.name}" (${e.punkte}): nur halbe Schritte möglich.`);
    const { id: eventId } = await trx.insertInto("event").values({
      season, name: e.name, points: Number(e.punkte), mode: "collect", visible: false, signups_close_at: now,
      description: `Übernommen aus Helferpunkte ${season}`, created_at: now, updated_at: now,
    }).returning("id").executeTakeFirstOrThrow();
    const dayIds: number[] = [];
    for (const day of dates) {
      dayIds.push((await trx.insertInto("event_day").values({ event_id: eventId, day }).returning("id").executeTakeFirstOrThrow()).id);
      days++;
    }
    const helped = new Set<number>();
    for (const x of old.raw.einsaetze.filter((r) => r.event_id === e.id)) {
      const person = personOf.get(x.person_id)!;
      if (helped.has(person)) continue; // two entries of one person: one Einsatz, points count once anyway
      helped.add(person);
      const { id } = await trx.insertInto("registration").values({
        person_id: person, event_id: eventId, day_id: dayIds[0]!, whole_day: true, status: "completed", verified: true, created_at: now, updated_at: now,
      }).returning("id").executeTakeFirstOrThrow();
      await trx.insertInto("registration_history").values({
        registration_id: id, at: now, actor_kind: "system", from_status: null, to_status: "completed", detail: `Übernommen aus Helferpunkte ${season}`,
      }).execute();
      registrations++;
    }
  }

  // Parity: what the page shows today against the same evaluation over the new data.
  const before = auswerten(old).teams;
  const externToTeam = new Map(old.raw.teams.filter((t) => t.extern_id !== null).map((t) => [t.extern_id!, t.id]));
  const after = auswerten(await helferDatenFromCore(trx, season, old, externToTeam, now)).teams;
  const parity = before.map((b): TeamParity => {
    const a = after.find((t) => t.teamId === b.teamId);
    return { teamId: b.teamId, name: b.name, old: [b.punkte, b.spieler, b.beteiligte], new: a ? [a.punkte, a.spieler, a.beteiligte] : [NaN, NaN, NaN] };
  });
  const ok = parity.every((p) => p.old.every((v, i) => v === p.new[i]));
  return { season, events: old.raw.events.length, days, registrations, teamAssignments, ...report, parity, ok };
}
