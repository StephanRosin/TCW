/**
 * Helper registrations: sign-up (direct and collect mode), status changes and promotion from the
 * reserve list. Mail, identity and routes come later (C3–C5); promotions are returned to the caller.
 *
 * Locking, always in this order, so two transactions never wait on each other in a circle:
 *   1. the persons advisory lock, shared (sign-ups run side by side, never during import or merge),
 *   2. the person row (one person cannot grab two overlapping shifts at once),
 *   3. the capacity row: the shift (direct mode) or the event day (collect mode),
 *   4. registration rows (status changes; promotion locks the reserve entries it moves).
 *
 * Time: dates and times are Europe/Zurich wall time. Instants are computed in SQL with
 * AT TIME ZONE 'Europe/Zurich'; "24 hours before" is interval '24 hours', not '1 day', so a DST
 * switch in between moves the wall-clock cutoff by an hour as it should. `now` comes from the caller.
 */
import { sql, type Transaction } from "kysely";
import type { TcwDb } from "../../db/kysely.js";
import type { TcwSchema } from "../../db/types.js";
import { CapacityError, ConflictError, ValidationError } from "../admin/errors.js";
import { lockPersonsShared } from "../admin/persons-admin.js";
import { enqueueMail } from "./outbox.js";
import { canTransition, OCCUPYING, type ActorKind, type Status } from "./transitions.js";

export type Trx = Transaction<TcwSchema>;

export interface Actor {
  kind: ActorKind;
  /** auth.admin_user id; required for admin actions. */
  adminId?: number;
}

export interface SignUpResult {
  id: number;
  status: "registered" | "waitlisted";
}

export interface StatusChangeResult {
  id: number;
  status: Status;
  /** The status found under the lock; equal to `status` when nothing changed (a racing change won). */
  from: Status;
  /** Registrations moved from the reserve list into the freed place (C4 mails them). */
  promoted: number[];
}

/** Automatic promotion stops this long before the shift (or the day) starts. */
const AUTO_PROMOTION_STOP = sql`interval '24 hours'`;
const ZONE = "Europe/Zurich";
const SIGNUPS_CLOSED = "Die Anmeldung für diesen Anlass ist geschlossen.";
/** Automatic promotion also stops once sign-up is closed: the plan is fixed, admins promote by hand. */
const OPEN_FOR_PROMOTION = (now: Date) => sql<boolean>`(event.signups_close_at IS NULL OR event.signups_close_at > ${now})`;

interface Common {
  personId: number;
  now: Date;
  /** true only when a verified device of this person signs up (identity.ts); admins see the flag. */
  verified: boolean;
  /** The address typed at sign-up; required from unverified devices. */
  email?: string | null;
  note?: string;
}

/**
 * The signing person: active, and from an unverified device only with an address this person holds
 * (the picker shows persons by address; the server never trusts the chosen id alone).
 */
async function lockSigningPerson(trx: Trx, input: Common): Promise<void> {
  await lockPerson(trx, input.personId);
  const person = await trx.selectFrom("person").select("active").where("id", "=", input.personId).executeTakeFirstOrThrow();
  if (!person.active) throw new ValidationError("Diese Person gibt es nicht.");
  if (input.verified) return;
  const email = input.email?.trim().toLowerCase() ?? "";
  const holds = email !== "" && await trx.selectFrom("person_email").select("person_id")
    .where("person_id", "=", input.personId).where("email", "=", email).executeTakeFirst();
  if (!holds) throw new ValidationError("Diese Person gibt es nicht.");
}

/** Lock order step 1+2 (see top). Exported for identity.ts, which must lock the person before a token row. */
export async function lockPerson(trx: Trx, personId: number): Promise<void> {
  await lockPersonsShared(trx);
  const person = await trx.selectFrom("person").select("id").where("id", "=", personId).forUpdate().executeTakeFirst();
  if (!person) throw new ValidationError("Diese Person gibt es nicht.");
}

export async function writeHistory(
  trx: Trx,
  entry: { registrationId: number; now: Date; actor: Actor; from: Status | null; to: Status; shiftId?: number | null; taskId?: number | null; detail?: string },
): Promise<void> {
  await trx.insertInto("registration_history").values({
    registration_id: entry.registrationId,
    at: entry.now,
    actor_kind: entry.actor.kind,
    actor_admin_id: entry.actor.adminId ?? null,
    from_status: entry.from,
    to_status: entry.to,
    shift_id: entry.shiftId ?? null,
    task_id: entry.taskId ?? null,
    detail: entry.detail ?? "",
  }).execute();
}

/** Direct mode: sign up for one shift; full shifts put the person on its reserve list. */
export function signUpDirect(db: TcwDb, input: DirectInput): Promise<SignUpResult> {
  return db.transaction().execute((trx) => signUpDirectIn(trx, input));
}

export type DirectInput = Common & { shiftId: number };
export type CollectInput = Common & { dayId: number; wholeDay: boolean; windowIds: number[] };

/** Same as signUpDirect inside the caller's transaction (identity.ts adds the mail tokens atomically). */
export async function signUpDirectIn(trx: Trx, input: DirectInput): Promise<SignUpResult> {
  await lockSigningPerson(trx, input);
  const shift = await trx
    .selectFrom("shift")
    .innerJoin("event_day", "event_day.id", "shift.day_id")
    .innerJoin("event", "event.id", "event_day.event_id")
    .select([
      "shift.id", "shift.max", "shift.starts", "shift.ends", "event_day.id as dayId", "event_day.day", "event.id as eventId", "event.mode", "event.visible",
      sql<boolean>`coalesce(event.signups_close_at <= ${input.now}, false)`.as("closed"),
      sql<boolean>`(event_day.day + shift.starts) AT TIME ZONE ${ZONE} <= ${input.now}`.as("started"),
    ])
    .where("shift.id", "=", input.shiftId)
    .forUpdate("shift")
    .executeTakeFirst();
  if (!shift?.visible) throw new ValidationError("Diese Schicht gibt es nicht.");
  if (shift.mode !== "direct") throw new ValidationError("Für diesen Anlass meldet man sich mit seiner Verfügbarkeit an, nicht für eine Schicht.");
  if (shift.started) throw new ValidationError("Diese Schicht hat schon begonnen.");
  if (shift.closed) throw new ValidationError(SIGNUPS_CLOSED);

  await assertNoClash(trx, input.personId, shift);
  const status = (await placeFree(trx, { kind: "shift", id: shift.id })) ? "registered" : "waitlisted";
  const row = await trx.insertInto("registration").values({
    person_id: input.personId,
    event_id: shift.eventId,
    day_id: shift.dayId,
    shift_id: shift.id,
    status,
    verified: input.verified,
    waitlisted_at: status === "waitlisted" ? input.now : null,
    note: input.note ?? "",
    signup_email: input.email ?? null,
    created_at: input.now,
    updated_at: input.now,
  }).returning("id").executeTakeFirstOrThrow();
  await writeHistory(trx, { registrationId: row.id, now: input.now, actor: { kind: "member" }, from: null, to: status, shiftId: shift.id });
  return { id: row.id, status };
}

/** Collect mode: report availability for a day ("Ganzer Tag" or windows); beyond the day's need → reserve. */
export function signUpCollect(db: TcwDb, input: CollectInput): Promise<SignUpResult> {
  return db.transaction().execute((trx) => signUpCollectIn(trx, input));
}

export async function signUpCollectIn(trx: Trx, input: CollectInput): Promise<SignUpResult> {
  const windowIds = [...new Set(input.windowIds)];
  if (input.wholeDay === windowIds.length > 0) throw new ValidationError("Bitte „Ganzer Tag“ oder mindestens ein Zeitfenster wählen, nicht beides.");
  await lockSigningPerson(trx, input);
  const day = await trx
    .selectFrom("event_day")
    .innerJoin("event", "event.id", "event_day.event_id")
    .select(["event_day.id", "event.id as eventId", "event.mode", "event.visible",
      sql<boolean>`coalesce(event.signups_close_at <= ${input.now}, false)`.as("closed"),
      sql<boolean>`event_day.day::timestamp AT TIME ZONE ${ZONE} <= ${input.now}`.as("started")])
    .where("event_day.id", "=", input.dayId)
    .forUpdate("event_day")
    .executeTakeFirst();
  if (!day?.visible) throw new ValidationError("Diesen Tag gibt es nicht.");
  if (day.mode !== "collect") throw new ValidationError("Für diesen Anlass meldet man sich für eine Schicht an.");
  if (day.started) throw new ValidationError("Dieser Tag hat schon begonnen.");
  if (day.closed) throw new ValidationError(SIGNUPS_CLOSED);
  if (windowIds.length > 0) {
    const own = await trx.selectFrom("availability_window").select("id").where("day_id", "=", day.id).where("id", "in", windowIds).execute();
    if (own.length !== windowIds.length) throw new ValidationError("Ein gewähltes Zeitfenster gehört nicht zu diesem Tag.");
  }
  await assertNotOnDay(trx, input.personId, day.id);
  const status = (await placeFree(trx, { kind: "day", id: day.id })) ? "registered" : "waitlisted";
  const row = await trx.insertInto("registration").values({
    person_id: input.personId,
    event_id: day.eventId,
    day_id: day.id,
    whole_day: input.wholeDay,
    status,
    verified: input.verified,
    waitlisted_at: status === "waitlisted" ? input.now : null,
    note: input.note ?? "",
    signup_email: input.email ?? null,
    created_at: input.now,
    updated_at: input.now,
  }).returning("id").executeTakeFirstOrThrow();
  if (windowIds.length > 0) {
    await trx.insertInto("registration_window").values(windowIds.map((w) => ({ registration_id: row.id, window_id: w }))).execute();
  }
  await writeHistory(trx, { registrationId: row.id, now: input.now, actor: { kind: "member" }, from: null, to: status });
  return { id: row.id, status };
}

export interface Scope {
  kind: "shift" | "day";
  id: number;
}

const columnOf = (scope: Scope) => (scope.kind === "shift" ? "shift_id" : "day_id");

/** Registrations in a shift or on a day with one of the statuses. */
async function countIn(trx: Trx, scope: Scope, statuses: readonly Status[]): Promise<number> {
  const row = await trx.selectFrom("registration").select((eb) => eb.fn.countAll<number>().as("n"))
    .where(columnOf(scope), "=", scope.id).where("status", "in", statuses).executeTakeFirstOrThrow();
  return row.n;
}

/**
 * Places in a shift (`max`) or on a day: the need, else the sum of its shifts' minimums; a day
 * without need and without shifts is not planned yet and takes everyone.
 */
export async function capacityOf(trx: Trx, scope: Scope): Promise<number> {
  if (scope.kind === "shift") {
    return (await trx.selectFrom("shift").select("max").where("id", "=", scope.id).executeTakeFirstOrThrow()).max;
  }
  const day = await trx.selectFrom("event_day").select("need").where("id", "=", scope.id).executeTakeFirstOrThrow();
  if (day.need !== null) return day.need;
  const row = await trx.selectFrom("shift").select((eb) => eb.fn.sum<number | null>("min").as("n")).where("day_id", "=", scope.id).executeTakeFirstOrThrow();
  return row.n ?? Number.POSITIVE_INFINITY;
}

/** A newcomer gets a place only if one is free and nobody is waiting for it (no queue jumping). */
export async function placeFree(trx: Trx, scope: Scope): Promise<boolean> {
  return (await countIn(trx, scope, OCCUPYING)) < (await capacityOf(trx, scope)) && (await countIn(trx, scope, ["waitlisted"])) === 0;
}

/** Direct mode: no two live registrations of a person in overlapping shifts on the same date. */
export async function assertNoClash(trx: Trx, personId: number, shift: { day: string; starts: string; ends: string }, exceptId?: number): Promise<void> {
  // A reserve place counts: it may turn into a place.
  let q = trx
    .selectFrom("registration")
    .innerJoin("shift", "shift.id", "registration.shift_id")
    .innerJoin("event_day", "event_day.id", "shift.day_id")
    .select("registration.id")
    .where("registration.person_id", "=", personId)
    .where("registration.status", "in", ["registered", "waitlisted"])
    .where("event_day.day", "=", shift.day)
    .where("shift.starts", "<", shift.ends)
    .where("shift.ends", ">", shift.starts);
  if (exceptId !== undefined) q = q.where("registration.id", "!=", exceptId);
  if (await q.executeTakeFirst()) throw new ConflictError("Du bist zu dieser Zeit schon für eine andere Schicht eingetragen.");
}

/** Collect mode: one live registration per person and day. */
async function assertNotOnDay(trx: Trx, personId: number, dayId: number, exceptId?: number): Promise<void> {
  let q = trx.selectFrom("registration").select("id")
    .where("person_id", "=", personId).where("day_id", "=", dayId).where("status", "!=", "cancelled");
  if (exceptId !== undefined) q = q.where("id", "!=", exceptId);
  if (await q.executeTakeFirst()) throw new ConflictError("Du bist für diesen Tag schon eingetragen.");
}

/**
 * Fills free places from the reserve list, oldest first, while the shift (or day) starts more than
 * 24 hours after `now` and sign-up is still open. Caller holds the lock on the scope row. Returns the promoted registrations.
 */
export async function promoteInScope(trx: Trx, scope: Scope, now: Date): Promise<number[]> {
  const info = scope.kind === "shift"
    ? await trx.selectFrom("shift").innerJoin("event_day", "event_day.id", "shift.day_id").innerJoin("event", "event.id", "event_day.event_id")
      .select(sql<boolean>`(event_day.day + shift.starts) AT TIME ZONE ${ZONE} - ${AUTO_PROMOTION_STOP} > ${now} AND ${OPEN_FOR_PROMOTION(now)}`.as("open"))
      .where("shift.id", "=", scope.id).executeTakeFirstOrThrow()
    : await trx.selectFrom("event_day").innerJoin("event", "event.id", "event_day.event_id")
      .select(sql<boolean>`event_day.day::timestamp AT TIME ZONE ${ZONE} - ${AUTO_PROMOTION_STOP} > ${now} AND ${OPEN_FOR_PROMOTION(now)}`.as("open"))
      .where("event_day.id", "=", scope.id).executeTakeFirstOrThrow();
  if (!info.open) return [];
  const free = (await capacityOf(trx, scope)) - (await countIn(trx, scope, OCCUPYING));
  if (free <= 0) return [];
  let waiting = trx.selectFrom("registration").select(["id", "shift_id"])
    .where(columnOf(scope), "=", scope.id).where("status", "=", "waitlisted")
    .orderBy("waitlisted_at").orderBy("id");
  if (Number.isFinite(free)) waiting = waiting.limit(free);
  const next = await waiting.forUpdate().execute();
  const ids = next.map((r) => r.id);
  if (ids.length === 0) return [];
  await trx.updateTable("registration").set({ status: "registered", updated_at: now }).where("id", "in", ids).execute();
  await trx.insertInto("registration_history").values(next.map((r) => ({
    registration_id: r.id, at: now, actor_kind: "system", from_status: "waitlisted", to_status: "registered",
    shift_id: r.shift_id, detail: "Von der Reserveliste nachgerückt",
  }))).execute();
  await Promise.all(ids.map((id) => enqueueMail(trx, { kind: "promoted", registrationId: id, now })));
  return ids;
}

/** Promotion after capacity grew (admin raised max or the need); same rules as after a cancellation. */
export function promoteWaitlisted(db: TcwDb, scope: Scope, now: Date): Promise<number[]> {
  return db.transaction().execute(async (trx) => {
    await lockScope(trx, scope);
    return promoteInScope(trx, scope, now);
  });
}

export async function lockScope(trx: Trx, scope: Scope): Promise<void> {
  const table = scope.kind === "shift" ? "shift" : "event_day";
  const row = await trx.selectFrom(table).select("id").where("id", "=", scope.id).forUpdate().executeTakeFirst();
  if (!row) throw new ValidationError("Diese Schicht oder diesen Tag gibt es nicht.");
}

/**
 * Moves a registration to another status, enforcing the transition table and the member's
 * cancellation cutoff; any helper admin may correct an outcome (the history shows who). A cancelled
 * place is offered to the reserve list at once.
 */
export interface StatusChangeInput {
  registrationId: number; to: Status; actor: Actor; now: Date; detail?: string;
  /** Admin only: give a place although the shift or day is full (the admin UI warns first). */
  overCapacity?: boolean;
}

export function changeStatus(db: TcwDb, input: StatusChangeInput): Promise<StatusChangeResult> {
  return db.transaction().execute((trx) => changeStatusIn(trx, input));
}

/** Same as changeStatus inside the caller's transaction. */
/**
 * Collect mode keeps a plan only on registered rows: leaving `registered` drops the draft (the place is
 * free for the planner), and coming back starts unassigned, so an old place is never reused over the limit.
 */
function planReset(mode: string, from: Status, to: Status) {
  if (mode !== "collect") return {};
  if (to === "registered") {
    // Back from the reserve or a cancellation: unassigned. Correcting an outcome (completed → registered)
    // keeps what the helper was told, and the draft matches it again, so publishing sends nothing.
    if (from === "cancelled" || from === "waitlisted") return { shift_id: null, task_id: null, planned_shift_id: null, planned_task_id: null };
    return { planned_shift_id: sql<number | null>`shift_id`, planned_task_id: sql<number | null>`task_id` };
  }
  if (from === "registered") return { planned_shift_id: null, planned_task_id: null };
  return {};
}

export async function changeStatusIn(trx: Trx, input: StatusChangeInput): Promise<StatusChangeResult> {
  if (input.actor.kind === "admin" && input.actor.adminId === undefined) throw new Error("admin actions need adminId");
  const owner = await trx.selectFrom("registration").select("person_id").where("id", "=", input.registrationId).executeTakeFirst();
  if (!owner) throw new ValidationError("Diese Anmeldung gibt es nicht.");
  await lockPerson(trx, owner.person_id);
  // Read the place only now: whoever moves a registration (planner, admin move) holds the person lock,
  // so shift and day cannot change between this read and the scope lock below.
  const ref = await trx.selectFrom("registration").select(["person_id", "shift_id", "day_id", "event_id"]).where("id", "=", input.registrationId).executeTakeFirstOrThrow();
  const event = await trx.selectFrom("event").select("mode").where("id", "=", ref.event_id).executeTakeFirstOrThrow();
  // Capacity lives on the shift in direct mode and on the day in collect mode.
  const scope: Scope = event.mode === "direct" && ref.shift_id !== null ? { kind: "shift", id: ref.shift_id } : { kind: "day", id: ref.day_id };
  await lockScope(trx, scope);
  const reg = await trx
    .selectFrom("registration")
    .innerJoin("event_day", "event_day.id", "registration.day_id")
    .innerJoin("event", "event.id", "registration.event_id")
    .leftJoin("shift", "shift.id", "registration.shift_id")
    .select([
      "registration.id", "registration.status", "registration.shift_id", "registration.task_id", "registration.person_id",
      "registration.day_id", "event_day.day", "shift.starts", "shift.ends",
      // Start of the shift, or of the day while no shift is assigned (collect mode).
      sql<boolean>`(event_day.day + coalesce(shift.starts, time '00:00')) AT TIME ZONE ${ZONE}
        - make_interval(hours => event.cancel_cutoff_hours) > ${input.now}`.as("beforeCutoff"),
    ])
    .where("registration.id", "=", input.registrationId)
    .forUpdate("registration")
    .executeTakeFirstOrThrow();
  const from = reg.status as Status;
  if (from === input.to) return { id: reg.id, status: from, from, promoted: [] };
  if (!canTransition(from, input.to, input.actor.kind)) throw new ValidationError("Dieser Statuswechsel ist nicht erlaubt.");
  if (input.actor.kind === "member" && from === "registered" && !reg.beforeCutoff) {
    throw new ValidationError("Abmelden geht jetzt nur noch über die Organisatoren.");
  }
  if (input.to === "registered" && (from === "waitlisted" || from === "cancelled")) {
    await assertPlaceFor(trx, { ...reg, from }, scope, input.actor.kind === "admin" && input.overCapacity === true);
  }

  await trx.updateTable("registration").set({ status: input.to, updated_at: input.now, ...planReset(event.mode, from, input.to) }).where("id", "=", reg.id).execute();
  await writeHistory(trx, { registrationId: reg.id, now: input.now, actor: input.actor, from, to: input.to, shiftId: reg.shift_id, taskId: reg.task_id, detail: input.detail });
  const freed = OCCUPYING.includes(from) && !OCCUPYING.includes(input.to);
  const promoted = freed ? await promoteInScope(trx, scope, input.now) : [];
  return { id: reg.id, status: input.to, from, promoted };
}

/**
 * Reserve entries end with their day: after it, they become `cancelled` (actor system, no mail) and
 * show as "nicht eingesetzt". Run by the admin's background jobs; returns how many were closed.
 */
export function closeEndedWaitlists(db: TcwDb, now: Date): Promise<number> {
  return db.transaction().execute(async (trx) => {
    // Only rows of days that are over: promotion (which also locks reserve rows) never touches them.
    const ended = await trx.selectFrom("registration").innerJoin("event_day", "event_day.id", "registration.day_id")
      .select(["registration.id", "registration.shift_id"])
      .where("registration.status", "=", "waitlisted")
      .where(sql<boolean>`(event_day.day + 1)::timestamp AT TIME ZONE ${ZONE} <= ${now}`)
      .orderBy("registration.id").forUpdate("registration").execute();
    if (ended.length === 0) return 0;
    await trx.updateTable("registration").set({ status: "cancelled", updated_at: now }).where("id", "in", ended.map((r) => r.id)).execute();
    await trx.insertInto("registration_history").values(ended.map((r) => ({
      registration_id: r.id, at: now, actor_kind: "system", from_status: "waitlisted", to_status: "cancelled",
      shift_id: r.shift_id, detail: "Anlass vorbei, nicht eingesetzt",
    }))).execute();
    return ended.length;
  });
}

/** Promotion by an admin or reinstating a cancellation: the place must exist and the person be free. */
async function assertPlaceFor(
  trx: Trx,
  reg: { id: number; from: Status; person_id: number; day_id: number; day: string; starts: string | null; ends: string | null },
  scope: Scope,
  overCapacity: boolean,
): Promise<void> {
  if (reg.from === "cancelled") {
    if (scope.kind === "shift" && reg.starts !== null && reg.ends !== null) {
      await assertNoClash(trx, reg.person_id, { day: reg.day, starts: reg.starts, ends: reg.ends }, reg.id);
    } else {
      await assertNotOnDay(trx, reg.person_id, reg.day_id, reg.id);
    }
  }
  const full = (await countIn(trx, scope, OCCUPYING)) >= (await capacityOf(trx, scope));
  if (full && !overCapacity) throw new CapacityError(scope.kind === "shift" ? "Diese Schicht ist voll." : "Dieser Tag ist voll.");
}
