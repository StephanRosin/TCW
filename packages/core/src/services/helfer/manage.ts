/**
 * Helfer admin (C7b): an event's registrations and status changes by an admin, one by one or in bulk.
 *
 * Every change goes through `changeStatusIn` (transition table, capacity, reserve). Each row runs in its
 * own transaction, so one refusal does not undo the others; the result says per row what happened.
 * Mails: an admin cancel tells the helper (same text as a member cancel), a manual promotion from the
 * reserve tells them like an automatic one. Outcomes (erledigt, nicht gebraucht, nicht erschienen) and
 * corrections send nothing.
 */
import { sql } from "kysely";
import type { TcwDb } from "../../db/kysely.js";
import { CapacityError, ConflictError, ValidationError } from "../admin/errors.js";
import { personNameKey } from "@tcw/shared";
import { lockPersonsShared } from "../admin/persons-admin.js";
import { buildTeamTitle } from "../teams-service.js";
import { enqueueMail } from "./outbox.js";
import { assertNoClash, changeStatusIn, lockPerson, lockScope, placeFree, promoteInScope, writeHistory, type Trx } from "./registrations.js";
import { OCCUPYING } from "./transitions.js";
import { STATUSES, type Status } from "./transitions.js";

const hhmm = (t: string): string => t.slice(0, 5);

const reported = (wholeDay: boolean, windows: string | null): string | null => (wholeDay ? "Ganzer Tag" : windows);

export interface EventRegistration {
  id: number; personId: number; name: string; team: string | null; dayId: number; day: string; shiftId: number | null;
  shift: string | null; task: string | null; availability: string | null; status: Status; verified: boolean; hasEmail: boolean; note: string;
  /** 1-based place on the reserve of its shift (direct) or day (collect); null when not waiting. */
  waitlistPosition: number | null;
}

/** All registrations of an event, every status, by day, shift start, status and sign-up order. */
export async function eventRegistrations(db: TcwDb, eventId: number): Promise<EventRegistration[]> {
  const event = await db.selectFrom("event").select(["season", "mode"]).where("id", "=", eventId).executeTakeFirst();
  if (!event) throw new ValidationError("Diesen Anlass gibt es nicht.");
  const rows = await db.selectFrom("registration")
    .innerJoin("person", "person.id", "registration.person_id")
    .innerJoin("event_day", "event_day.id", "registration.day_id")
    .leftJoin("shift", "shift.id", "registration.shift_id")
    .leftJoin("task", "task.id", "registration.task_id")
    .leftJoin("team_assignment", (j) => j.onRef("team_assignment.person_id", "=", "person.id")
      .on("team_assignment.season", "=", event.season).on("team_assignment.is_primary", "=", true))
    .leftJoin("team", "team.id", "team_assignment.team_id")
    .select([
      "registration.id", "registration.person_id", "person.name", "registration.day_id", "registration.shift_id", sql<string>`to_char(event_day.day, 'YYYY-MM-DD')`.as("day"),
      "shift.label", "shift.starts", "shift.ends", "task.name as task", "registration.status", "registration.verified", "registration.note",
      "registration.whole_day", "team.gender", "team.category", "team.liga",
      sql<boolean>`EXISTS (SELECT 1 FROM core.person_email pe WHERE pe.person_id = person.id)`.as("hasEmail"),
      sql<string | null>`(SELECT string_agg(w.label, ', ' ORDER BY w.starts) FROM helfer.registration_window rw
        JOIN helfer.availability_window w ON w.id = rw.window_id WHERE rw.registration_id = registration.id)`.as("windows"),
      // Same queue as promotion: per shift in direct mode, per day in collect mode, FIFO by waitlisted_at.
      sql<number | null>`CASE WHEN registration.status = 'waitlisted' THEN (
        SELECT count(*) FROM helfer.registration o WHERE o.status = 'waitlisted'
          AND (CASE WHEN ${event.mode} = 'direct' THEN o.shift_id IS NOT DISTINCT FROM registration.shift_id ELSE o.day_id = registration.day_id END)
          AND (o.waitlisted_at, o.id) < (registration.waitlisted_at, registration.id))::int + 1 END`.as("position"),
    ])
    .where("registration.event_id", "=", eventId)
    .orderBy("event_day.day").orderBy("shift.starts").orderBy(sql`registration.status = 'waitlisted'`)
    .orderBy(sql`coalesce(registration.waitlisted_at, registration.created_at)`).orderBy("registration.id")
    .execute();
  return rows.map((r) => ({
    id: r.id, personId: r.person_id, name: r.name, team: r.gender && r.category ? buildTeamTitle(r.gender, r.category, r.liga ?? "") : null,
    dayId: r.day_id, day: r.day, shiftId: r.shift_id,
    shift: r.label && r.starts && r.ends ? `${r.label}, ${hhmm(r.starts)}–${hhmm(r.ends)}` : null, task: r.task,
    availability: event.mode === "collect" ? reported(r.whole_day, r.windows) : null,
    status: r.status as Status, verified: r.verified, hasEmail: r.hasEmail, note: r.note, waitlistPosition: r.position,
  }));
}

export interface AdminStatusInput {
  /** Checked here against the status list (it comes straight from the route). */
  registrationIds: number[]; to: string; adminId: number; now: Date;
  /** Give a place although the shift or day is full (the screen asks first). */
  overCapacity?: boolean;
}
export type AdminStatusResult = { id: number; ok: true; status: Status; promoted: number[] } | { id: number; ok: false; error: string; full?: true };

/**
 * Cancel tells the helper, unless the day is over (then it is a correction after the fact); a move up
 * from the reserve tells them like an automatic promotion.
 */
async function mailFor(trx: Trx, id: number, from: Status, to: Status, now: Date): Promise<void> {
  if (from === "waitlisted" && to === "registered") {
    await enqueueMail(trx, { kind: "promoted", registrationId: id, now });
    return;
  }
  if (to !== "cancelled") return;
  const reg = await trx.selectFrom("registration").innerJoin("event_day", "event_day.id", "registration.day_id")
    .select(["registration.person_id", sql<boolean>`event_day.day < (${now}::timestamptz AT TIME ZONE 'Europe/Zurich')::date`.as("over")])
    .where("registration.id", "=", id).executeTakeFirstOrThrow();
  if (!reg.over) await enqueueMail(trx, { kind: "cancelled", personId: reg.person_id, registrationId: id, now });
}

/** Changes the status of each registration in its own transaction; refusals are reported per row. */
export async function adminChangeStatus(db: TcwDb, input: AdminStatusInput): Promise<AdminStatusResult[]> {
  if (!(STATUSES as readonly string[]).includes(input.to)) throw new ValidationError("Ungültiger Status.");
  const to = input.to as Status;
  const ids = [...new Set(input.registrationIds)];
  if (ids.length === 0 || ids.length > 500) throw new ValidationError("1 bis 500 Anmeldungen auswählen.");
  const results: AdminStatusResult[] = [];
  // One after the other on purpose: each in its own transaction, in the order shown (reserve is FIFO).
  for (const id of ids) {
    try {
      const done = await db.transaction().execute(async (trx) => {
        const change = await changeStatusIn(trx, {
          registrationId: id, to, actor: { kind: "admin", adminId: input.adminId }, now: input.now, overCapacity: input.overCapacity,
        });
        // `from` is read under the lock: a racing change that already did this queues no second mail.
        if (change.from !== to) await mailFor(trx, id, change.from, to, input.now);
        return change;
      });
      results.push({ id, ok: true, status: done.status, promoted: done.promoted });
    } catch (error) {
      // Only a full shift or day may be overridden; a clash or a second sign-up on the day may not.
      if (error instanceof CapacityError) results.push({ id, ok: false, error: error.message, full: true });
      else if (error instanceof ConflictError || error instanceof ValidationError) results.push({ id, ok: false, error: error.message });
      else throw error;
    }
  }
  return results;
}

/**
 * Direct mode: an admin moves a registered helper to another shift of the same event. Locks: person, then
 * both shifts in id order (a sign-up locks person, then its shift). The target must be free (or
 * `overCapacity`) and must not clash with the helper's other shifts; the place left behind goes to the
 * reserve of the old shift. The helper gets "Deine Einteilung" with the new shift.
 */
export function moveRegistration(
  db: TcwDb, input: { registrationId: number; toShiftId: number; adminId: number; now: Date; overCapacity?: boolean },
): Promise<{ promoted: number[] }> {
  return db.transaction().execute(async (trx) => {
    const owner = await trx.selectFrom("registration").select("person_id").where("id", "=", input.registrationId).executeTakeFirst();
    if (!owner) throw new ValidationError("Diese Anmeldung gibt es nicht.");
    await lockPerson(trx, owner.person_id);
    const reg = await trx.selectFrom("registration").innerJoin("event", "event.id", "registration.event_id")
      .select(["registration.id", "registration.status", "registration.shift_id", "registration.task_id", "registration.event_id", "registration.person_id", "event.mode"])
      .where("registration.id", "=", input.registrationId).executeTakeFirstOrThrow();
    if (reg.mode !== "direct") throw new ValidationError("Bei Anlässen mit Verfügbarkeiten wird im Schichtplaner eingeteilt.");
    if (reg.status !== "registered") throw new ValidationError("Nur eingetragene Helfer lassen sich verschieben.");
    if (reg.shift_id === input.toShiftId) return { promoted: [] };
    const targetEvent = await trx.selectFrom("shift").innerJoin("event_day", "event_day.id", "shift.day_id")
      .select("event_day.event_id").where("shift.id", "=", input.toShiftId).executeTakeFirst();
    if (targetEvent?.event_id !== reg.event_id) throw new ValidationError("Diese Schicht gehört nicht zu diesem Anlass.");
    for (const id of [reg.shift_id!, input.toShiftId].sort((a, b) => a - b)) await lockScope(trx, { kind: "shift", id });
    // Max and times only now: a shift edit waits on the shift lock, so they cannot change before the move commits.
    const target = await trx.selectFrom("shift").innerJoin("event_day", "event_day.id", "shift.day_id")
      .select(["shift.id", "shift.day_id", "shift.max", "shift.starts", "shift.ends", sql<string>`to_char(event_day.day, 'YYYY-MM-DD')`.as("day")])
      .where("shift.id", "=", input.toShiftId).executeTakeFirstOrThrow();
    const taken = await trx.selectFrom("registration").select((eb) => eb.fn.countAll<number>().as("n"))
      .where("shift_id", "=", target.id).where("status", "in", OCCUPYING as string[]).executeTakeFirstOrThrow();
    const waiting = await trx.selectFrom("registration").select("id").where("shift_id", "=", target.id).where("status", "=", "waitlisted").limit(1).executeTakeFirst();
    // Like a sign-up: no place while the shift is full or others wait for it, unless the admin insists.
    if ((Number(taken.n) >= target.max || waiting) && !input.overCapacity) throw new CapacityError("Diese Schicht ist voll.");
    await assertNoClash(trx, reg.person_id, { day: target.day, starts: target.starts, ends: target.ends }, reg.id);
    const old = await trx.selectFrom("shift").select(["label", "starts", "ends"]).where("id", "=", reg.shift_id!).executeTakeFirstOrThrow();
    await trx.updateTable("registration").set({ shift_id: target.id, day_id: target.day_id, task_id: null, updated_at: input.now })
      .where("id", "=", reg.id).execute();
    await writeHistory(trx, {
      registrationId: reg.id, now: input.now, actor: { kind: "admin", adminId: input.adminId }, from: "registered", to: "registered",
      shiftId: target.id, detail: `verschoben von ${old.label} ${hhmm(old.starts)}–${hhmm(old.ends)} (Schicht ${reg.shift_id})`,
    });
    await enqueueMail(trx, { kind: "assignment", registrationId: reg.id, now: input.now });
    const promoted = await promoteInScope(trx, { kind: "shift", id: reg.shift_id! }, input.now);
    return { promoted };
  });
}

/** Persons for "Helfer eintragen": active persons whose name contains the text, at most 20, with primary team of the season. */
export async function findPersons(db: TcwDb, text: string, season?: number): Promise<{ id: number; name: string; kind: string; team: string | null }[]> {
  const needle = text.trim();
  if (needle.length < 2) return [];
  const targetSeason = season ?? (await db.selectFrom("season").select("year").where("is_current", "=", true).executeTakeFirst())?.year;
  // The text is matched literally: escape LIKE's wildcards.
  const pattern = `%${needle.replaceAll("\\", String.raw`\\`).replaceAll("%", String.raw`\%`).replaceAll("_", String.raw`\_`)}%`;
  const rows = await db.selectFrom("person")
    .leftJoin("team_assignment", (j) => {
      const base = j.onRef("team_assignment.person_id", "=", "person.id").on("team_assignment.is_primary", "=", true);
      return targetSeason === undefined ? base.on(sql<boolean>`false`) : base.on("team_assignment.season", "=", targetSeason);
    })
    .leftJoin("team", "team.id", "team_assignment.team_id")
    .select(["person.id", "person.name", "person.kind", "team.gender", "team.category", "team.liga"])
    .where("person.active", "=", true)
    .where("person.name", "ilike", pattern).orderBy("person.name").orderBy("person.id").limit(20).execute();
  return rows.map((r) => ({
    id: r.id, name: r.name, kind: r.kind,
    team: r.gender && r.category ? buildTeamTitle(r.gender, r.category, r.liga ?? "") : null,
  }));
}

/**
 * "Helfer eintragen": the admin adds a person to a shift (direct) or a day (collect, whole day), e.g. someone
 * who helped without signing up, or who signed up by phone. `registered` needs a free place (or
 * `overCapacity`) and no clash; `completed` is for help already given and skips both. No mail: the admin
 * talked to the person. Locks as a sign-up: person, then the shift or day.
 * `newPerson` instead of `personId` creates an external helper (a guest without address) in the same
 * transaction, so a refusal ("voll") leaves no orphan person behind.
 */
const EXTERNAL_NAME_LOCK = 72_390_032;

/** An external helper: name only, no address, so no mail ever reaches them. Refuses a name the club already has. */
async function createExternal(trx: Trx, raw: string): Promise<number> {
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name.includes(" ") || name.length > 120 || /\p{Cc}/u.test(name)) throw new ValidationError("Bitte Vor- und Nachname angeben.");
  // Serialises two admins adding the same name at once; inactive persons count too (the search hides them).
  await sql`select pg_advisory_xact_lock(${EXTERNAL_NAME_LOCK})`.execute(trx);
  const key = personNameKey(name);
  // shortcut: compares against every person in memory (a club has a few thousand); a key column if that grows.
  const all = await trx.selectFrom("person").select(["name", "active"]).execute();
  const twin = all.find((p) => personNameKey(p.name) === key);
  // Name the stored spelling: the search matches it literally ("Mueller" does not find "Müller").
  if (twin) throw new ConflictError(twin.active ? `„${twin.name}“ gibt es schon: bitte so in der Suche eingeben und wählen.` : `„${twin.name}“ gibt es schon, ist aber nicht mehr aktiv.`);
  const { id } = await trx.insertInto("person").values({ name, kind: "guest" }).returning("id").executeTakeFirstOrThrow();
  return id;
}

export async function adminAddRegistration(db: TcwDb, input: {
  personId?: number; newPerson?: string; shiftId?: number; dayId?: number; status: string; adminId: number; now: Date; overCapacity?: boolean;
}): Promise<{ id: number; personId: number }> {
  if (input.status !== "registered" && input.status !== "completed") throw new ValidationError("Nur eingetragen oder erledigt.");
  if ((input.shiftId === undefined) === (input.dayId === undefined)) throw new ValidationError("Bitte eine Schicht oder einen Tag wählen.");
  if ((input.personId === undefined) === (input.newPerson === undefined)) throw new ValidationError("Bitte eine Person wählen oder neu anlegen.");
  return db.transaction().execute(async (trx) => {
    // Imports and merges hold the persons lock exclusively; take it shared before reading names for the twin check.
    if (input.newPerson !== undefined) await lockPersonsShared(trx);
    const personId = input.personId ?? await createExternal(trx, input.newPerson!);
    await lockPerson(trx, personId);
    // The search lists active persons only; an anonymised one stays out by id too.
    const active = await trx.selectFrom("person").select("active").where("id", "=", personId).executeTakeFirstOrThrow();
    if (!active.active) throw new ValidationError("Diese Person ist nicht mehr aktiv.");
    const place = input.shiftId === undefined
      ? await trx.selectFrom("event_day").innerJoin("event", "event.id", "event_day.event_id")
        .select(["event_day.id as dayId", "event.id as eventId", "event.mode", sql<number | null>`null`.as("shiftId")])
        .where("event_day.id", "=", input.dayId!).executeTakeFirst()
      : await trx.selectFrom("shift").innerJoin("event_day", "event_day.id", "shift.day_id").innerJoin("event", "event.id", "event_day.event_id")
        .select(["event_day.id as dayId", "event.id as eventId", "event.mode", "shift.id as shiftId"])
        .where("shift.id", "=", input.shiftId).executeTakeFirst();
    if (!place) throw new ValidationError("Diese Schicht oder diesen Tag gibt es nicht.");
    const direct = place.mode === "direct";
    if (direct !== (input.shiftId !== undefined)) {
      throw new ValidationError(direct ? "Bei diesem Anlass bitte eine Schicht wählen." : "Bei diesem Anlass bitte einen Tag wählen; eingeteilt wird im Schichtplaner.");
    }
    const scope = direct ? { kind: "shift" as const, id: input.shiftId! } : { kind: "day" as const, id: place.dayId };
    await lockScope(trx, scope);
    const twin = await trx.selectFrom("registration").select("id").where("person_id", "=", personId).where("status", "<>", "cancelled")
      .$if(direct, (q) => q.where("shift_id", "=", input.shiftId!)).$if(!direct, (q) => q.where("day_id", "=", place.dayId))
      .executeTakeFirst();
    if (twin) throw new ConflictError(direct ? "Diese Person ist für diese Schicht schon eingetragen." : "Diese Person ist für diesen Tag schon gemeldet.");
    if (input.status === "registered") {
      if (!(await placeFree(trx, scope)) && !input.overCapacity) throw new CapacityError(direct ? "Diese Schicht ist voll." : "Dieser Tag ist voll.");
      if (direct) {
        const shift = await trx.selectFrom("shift").innerJoin("event_day", "event_day.id", "shift.day_id")
          .select(["shift.starts", "shift.ends", sql<string>`to_char(event_day.day, 'YYYY-MM-DD')`.as("day")])
          .where("shift.id", "=", input.shiftId!).executeTakeFirstOrThrow();
        await assertNoClash(trx, personId, shift);
      }
    }
    const { id } = await trx.insertInto("registration").values({
      person_id: personId, event_id: place.eventId, day_id: place.dayId, shift_id: direct ? input.shiftId! : null,
      whole_day: !direct, status: input.status, verified: true, created_at: input.now, updated_at: input.now,
    }).returning("id").executeTakeFirstOrThrow();
    await writeHistory(trx, {
      registrationId: id, now: input.now, actor: { kind: "admin", adminId: input.adminId }, from: null, to: input.status as Status,
      shiftId: direct ? input.shiftId! : null, detail: "vom Admin eingetragen",
    });
    return { id, personId };
  });
}
