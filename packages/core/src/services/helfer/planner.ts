/**
 * Shift planner (C6b), collect mode: admins assign each registered helper of a day to a shift and a task.
 * The plan is a draft (`planned_shift_id`/`planned_task_id`) until "Einteilung veröffentlichen" copies it
 * to `shift_id`/`task_id` and queues one mail per changed row. Everything a member sees (views,
 * reminders, mails) reads only the published columns.
 *
 * Lock order as in registrations.ts: person, then day, then shift; the counts are taken after locking.
 */
import { sql } from "kysely";
import type { TcwDb } from "../../db/kysely.js";
import { ConflictError, ValidationError } from "../admin/errors.js";
import { buildTeamTitle } from "../teams-service.js";
import { enqueueMail } from "./outbox.js";
import { assertNoClash, lockPerson, writeHistory, type Trx } from "./registrations.js";

const hhmm = (t: string): string => t.slice(0, 5);

export interface PlannerShift {
  id: number;
  label: string;
  starts: string;
  ends: string;
  max: number;
  /** Planned helpers (the draft). */
  planned: number;
  needs: { taskId: number; task: string; count: number; planned: number }[];
}

export interface PlannerRegistration {
  id: number;
  personId: number;
  name: string;
  team: string | null;
  status: string;
  verified: boolean;
  wholeDay: boolean;
  windowIds: number[];
  note: string;
  plannedShiftId: number | null;
  plannedTaskId: number | null;
  /** What the helper has been told (published). */
  shiftId: number | null;
  taskId: number | null;
  /** The draft differs from what was published. */
  changed: boolean;
}

export interface PlannerDay {
  id: number;
  day: string;
  eventId: number;
  event: string;
  need: number | null;
  windows: { id: number; label: string; starts: string; ends: string }[];
  shifts: PlannerShift[];
  /** Registered and reserve entries, in sign-up order (the reserve by its position). */
  registrations: PlannerRegistration[];
  unpublished: number;
}

/** One collect-mode day for the planner: shifts with task needs, every live registration with name and team. */
export async function plannerDay(db: TcwDb, dayId: number): Promise<PlannerDay> {
  const day = await db.selectFrom("event_day").innerJoin("event", "event.id", "event_day.event_id")
    .select(["event_day.id", "event_day.day", "event_day.need", "event.id as eventId", "event.name", "event.mode", "event.season"])
    .where("event_day.id", "=", dayId).executeTakeFirst();
  if (!day) throw new ValidationError("Diesen Tag gibt es nicht.");
  if (day.mode !== "collect") throw new ValidationError("Der Planer ist nur für Anlässe mit Verfügbarkeiten.");
  const windows = await db.selectFrom("availability_window").select(["id", "label", "starts", "ends"])
    .where("day_id", "=", dayId).orderBy("sort").orderBy("starts").execute();
  const shifts = await db.selectFrom("shift").select(["id", "label", "starts", "ends", "max"])
    .where("day_id", "=", dayId).orderBy("starts").orderBy("id").execute();
  const needs = shifts.length === 0 ? [] : await db.selectFrom("shift_task_need").innerJoin("task", "task.id", "shift_task_need.task_id")
    .select(["shift_task_need.shift_id", "shift_task_need.task_id", "shift_task_need.count", "task.name"])
    .where("shift_task_need.shift_id", "in", shifts.map((s) => s.id)).orderBy("task.sort").orderBy("task.name").execute();
  const regs = await db.selectFrom("registration").innerJoin("person", "person.id", "registration.person_id")
    .leftJoin("team_assignment", (j) => j.onRef("team_assignment.person_id", "=", "person.id")
      .on("team_assignment.season", "=", day.season).on("team_assignment.is_primary", "=", true))
    .leftJoin("team", "team.id", "team_assignment.team_id")
    .select([
      "registration.id", "registration.person_id", "person.name", "registration.status", "registration.verified", "registration.whole_day",
      "registration.note", "registration.planned_shift_id", "registration.planned_task_id", "registration.shift_id", "registration.task_id",
      "team.gender", "team.category", "team.liga",
    ])
    .where("registration.day_id", "=", dayId).where("registration.status", "in", ["registered", "waitlisted"])
    .orderBy(sql`registration.status = 'waitlisted'`).orderBy(sql`coalesce(registration.waitlisted_at, registration.created_at)`).orderBy("registration.id")
    .execute();
  const chosen = regs.length === 0 ? [] : await db.selectFrom("registration_window").select(["registration_id", "window_id"])
    .where("registration_id", "in", regs.map((r) => r.id)).execute();
  const live = regs.filter((r) => r.status === "registered");
  const plannedIn = (shiftId: number, taskId?: number): number =>
    live.filter((r) => r.planned_shift_id === shiftId && (taskId === undefined || r.planned_task_id === taskId)).length;
  const registrations = regs.map((r) => ({
    id: r.id, personId: r.person_id, name: r.name, status: r.status, verified: r.verified, wholeDay: r.whole_day, note: r.note,
    team: r.gender && r.category ? buildTeamTitle(r.gender, r.category, r.liga ?? "") : null,
    windowIds: chosen.filter((c) => c.registration_id === r.id).map((c) => c.window_id),
    plannedShiftId: r.planned_shift_id, plannedTaskId: r.planned_task_id, shiftId: r.shift_id, taskId: r.task_id,
    changed: r.status === "registered" && (r.planned_shift_id !== r.shift_id || r.planned_task_id !== r.task_id),
  }));
  return {
    id: day.id, day: day.day, eventId: day.eventId, event: day.name, need: day.need,
    windows: windows.map((w) => ({ id: w.id, label: w.label, starts: hhmm(w.starts), ends: hhmm(w.ends) })),
    shifts: shifts.map((s) => ({
      id: s.id, label: s.label, starts: hhmm(s.starts), ends: hhmm(s.ends), max: s.max, planned: plannedIn(s.id),
      needs: needs.filter((n) => n.shift_id === s.id).map((n) => ({ taskId: n.task_id, task: n.name, count: n.count, planned: plannedIn(s.id, n.task_id) })),
    })),
    registrations,
    unpublished: registrations.filter((r) => r.changed).length,
  };
}

export interface AssignInput {
  registrationId: number;
  /** null takes the helper out of the plan again. */
  shiftId: number | null;
  taskId: number | null;
  /** Assign outside the reported availability (the admin saw the warning). */
  override?: boolean;
  adminId: number;
  now: Date;
}

/** Thrown when the shift lies outside what the helper reported; the admin may repeat with `override`. */
export const OUTSIDE_AVAILABILITY = "Diese Schicht liegt ausserhalb der gemeldeten Zeit.";

/** Puts a registered helper into a shift (and task) of the draft, or takes them out. Limits are hard. */
export function assign(db: TcwDb, input: AssignInput): Promise<void> {
  return db.transaction().execute(async (trx) => {
    const ref = await trx.selectFrom("registration").select(["person_id"]).where("id", "=", input.registrationId).executeTakeFirst();
    if (!ref) throw new ValidationError("Diese Anmeldung gibt es nicht.");
    await lockPerson(trx, ref.person_id);
    const reg = await trx.selectFrom("registration").innerJoin("event", "event.id", "registration.event_id")
      .select(["registration.id", "registration.day_id", "registration.status", "registration.whole_day", "event.mode"])
      .where("registration.id", "=", input.registrationId).forUpdate("registration").executeTakeFirstOrThrow();
    if (reg.mode !== "collect") throw new ValidationError("Der Planer ist nur für Anlässe mit Verfügbarkeiten.");
    if (reg.status !== "registered") throw new ConflictError("Nur eingetragene Helfer können eingeteilt werden.");
    const { day } = await trx.selectFrom("event_day").select("day").where("id", "=", reg.day_id).forUpdate().executeTakeFirstOrThrow();
    if (input.shiftId === null) {
      if (input.taskId !== null) throw new ValidationError("Eine Aufgabe braucht eine Schicht.");
    } else {
      await checkPlace(trx, { ...input, shiftId: input.shiftId, dayId: reg.day_id, wholeDay: reg.whole_day, day, personId: ref.person_id });
    }
    await trx.updateTable("registration").set({ planned_shift_id: input.shiftId, planned_task_id: input.taskId, updated_at: input.now })
      .where("id", "=", reg.id).execute();
    await writeHistory(trx, {
      registrationId: reg.id, now: input.now, actor: { kind: "admin", adminId: input.adminId }, from: "registered", to: "registered",
      shiftId: input.shiftId, taskId: input.taskId, detail: planDetail(input),
    });
  });
}

function planDetail(input: AssignInput): string {
  if (input.shiftId === null) return "Planung: aus dem Plan genommen";
  return input.override ? "Planung: eingeteilt, ausserhalb der gemeldeten Zeit" : "Planung: eingeteilt";
}

async function checkPlace(trx: Trx, input: AssignInput & {
  shiftId: number; dayId: number; wholeDay: boolean; day: string; personId: number;
}): Promise<void> {
  const shift = await trx.selectFrom("shift").select(["id", "day_id", "max", "starts", "ends"]).where("id", "=", input.shiftId).forUpdate().executeTakeFirst();
  if (shift?.day_id !== input.dayId) throw new ValidationError("Diese Schicht gehört nicht zu diesem Tag.");
  await assertNoClash(trx, input.personId, { ...shift, day: input.day }, input.registrationId);
  const others = trx.selectFrom("registration").select((eb) => eb.fn.countAll<number>().as("n"))
    .where("planned_shift_id", "=", shift.id).where("status", "=", "registered").where("id", "<>", input.registrationId);
  if ((await others.executeTakeFirstOrThrow()).n >= shift.max) throw new ConflictError("Diese Schicht ist voll.");
  const needs = await trx.selectFrom("shift_task_need").select(["task_id", "count"]).where("shift_id", "=", shift.id).execute();
  if (input.taskId === null) {
    if (needs.length > 0) throw new ValidationError("Bitte eine Aufgabe wählen.");
  } else {
    const need = needs.find((n) => n.task_id === input.taskId);
    if (!need) throw new ValidationError("Diese Aufgabe ist in dieser Schicht nicht vorgesehen.");
    const task = await trx.selectFrom("task").select("active").where("id", "=", input.taskId).executeTakeFirstOrThrow();
    if (!task.active) throw new ValidationError("Diese Aufgabe ist deaktiviert.");
    const sameTask = await others.where("planned_task_id", "=", input.taskId).executeTakeFirstOrThrow();
    if (sameTask.n >= need.count) throw new ConflictError("Für diese Aufgabe sind schon alle eingeteilt.");
  }
  if (input.override || input.wholeDay) return;
  const windows = await trx.selectFrom("registration_window").innerJoin("availability_window", "availability_window.id", "registration_window.window_id")
    .select(["availability_window.starts", "availability_window.ends"]).where("registration_window.registration_id", "=", input.registrationId).execute();
  if (!covers(windows, shift)) throw new ConflictError(OUTSIDE_AVAILABILITY);
}

/** The reported windows together cover the whole shift (Vormittag + Nachmittag cover 11–15). Times are "HH:MM:SS". */
export function covers(windows: { starts: string; ends: string }[], shift: { starts: string; ends: string }): boolean {
  let reached = shift.starts;
  for (const w of [...windows].sort((a, b) => a.starts.localeCompare(b.starts))) {
    if (w.starts > reached) break;
    if (w.ends > reached) reached = w.ends;
  }
  return reached >= shift.ends;
}

/** Eine Direktbuchung kann nach der Planung dazugekommen sein. Alle Änderungen vor der ersten Mail prüfen. */
async function assertDraftFree(trx: Trx, day: string, changedIds: number[]): Promise<void> {
  const clash = await trx.selectFrom("registration as draft")
    .innerJoin("shift as planned", "planned.id", "draft.planned_shift_id")
    .innerJoin("registration as other", "other.person_id", "draft.person_id")
    .innerJoin("shift as booked", "booked.id", "other.shift_id")
    .innerJoin("event_day", "event_day.id", "booked.day_id")
    .innerJoin("person", "person.id", "draft.person_id")
    .select(["person.name", "planned.label as planned", "booked.label as booked"])
    .where("draft.id", "in", changedIds)
    .whereRef("other.id", "!=", "draft.id")
    .where("other.status", "in", ["registered", "waitlisted"])
    .where("event_day.day", "=", day)
    .whereRef("booked.starts", "<", "planned.ends")
    .whereRef("booked.ends", ">", "planned.starts")
    .executeTakeFirst();
  if (clash) throw new ConflictError(`${clash.name} ist während „${clash.planned}“ bereits für „${clash.booked}“ eingetragen.`);
}

export interface PublishResult { assigned: number; changed: number }

/**
 * "Einteilung veröffentlichen" for one day: every registered row whose draft differs becomes effective
 * and gets one mail, "Deine Einteilung" the first time, a change mail afterwards. Repeating it is a no-op.
 */
export function publishDay(db: TcwDb, input: { dayId: number; adminId: number; now: Date }): Promise<PublishResult> {
  return db.transaction().execute(async (trx) => {
    const persons = await trx.selectFrom("registration").select("person_id").distinct()
      .where("day_id", "=", input.dayId).where("status", "=", "registered").orderBy("person_id").execute();
    for (const p of persons) await lockPerson(trx, p.person_id);
    const day = await trx.selectFrom("event_day").innerJoin("event", "event.id", "event_day.event_id").select(["event.mode", "event_day.day"])
      .where("event_day.id", "=", input.dayId).forUpdate("event_day").executeTakeFirst();
    if (!day) throw new ValidationError("Diesen Tag gibt es nicht.");
    // Direct mode has no draft: publishing would wipe every chosen shift.
    if (day.mode !== "collect") throw new ValidationError("Der Planer ist nur für Anlässe mit Verfügbarkeiten.");
    const rows = await trx.selectFrom("registration").select(["id", "person_id", "shift_id", "planned_shift_id", "planned_task_id"])
      .where("day_id", "=", input.dayId).where("status", "=", "registered")
      .where(sql<boolean>`(planned_shift_id IS DISTINCT FROM shift_id OR planned_task_id IS DISTINCT FROM task_id)`)
      .orderBy("id").execute();
    const result: PublishResult = { assigned: 0, changed: 0 };
    if (rows.length === 0) return result;
    await assertDraftFree(trx, day.day, rows.map((r) => r.id));
    for (const r of rows) {
      await trx.updateTable("registration").set({ shift_id: r.planned_shift_id, task_id: r.planned_task_id, updated_at: input.now }).where("id", "=", r.id).execute();
      // A row differs, so a first publish always has a planned shift.
      const first = r.shift_id === null;
      await writeHistory(trx, {
        registrationId: r.id, now: input.now, actor: { kind: "admin", adminId: input.adminId }, from: "registered", to: "registered",
        shiftId: r.planned_shift_id, taskId: r.planned_task_id, detail: first ? "Einteilung veröffentlicht" : "Einteilung geändert",
      });
      await enqueueMail(trx, { kind: first ? "assignment" : "assignment_change", personId: r.person_id, registrationId: r.id, now: input.now });
      if (first) result.assigned++; else result.changed++;
    }
    return result;
  });
}

/** The planner's navigation: collect-mode events of a season with their days and unpublished changes. */
export async function plannerEvents(db: TcwDb, season: number): Promise<{ id: number; name: string; days: { id: number; day: string; unpublished: number }[] }[]> {
  const rows = await db.selectFrom("event").innerJoin("event_day", "event_day.event_id", "event.id")
    .select([
      "event.id", "event.name", "event_day.id as dayId", "event_day.day",
      sql<number>`(SELECT count(*) FROM helfer.registration r WHERE r.day_id = event_day.id AND r.status = 'registered'
        AND (r.planned_shift_id IS DISTINCT FROM r.shift_id OR r.planned_task_id IS DISTINCT FROM r.task_id))::int`.as("unpublished"),
    ])
    .where("event.mode", "=", "collect").where("event.season", "=", season).orderBy("event_day.day").orderBy("event.id").execute();
  const events = new Map<number, { id: number; name: string; days: { id: number; day: string; unpublished: number }[] }>();
  for (const r of rows) {
    const event = events.get(r.id) ?? { id: r.id, name: r.name, days: [] };
    event.days.push({ id: r.dayId, day: r.day, unpublished: r.unpublished });
    events.set(r.id, event);
  }
  return [...events.values()];
}
