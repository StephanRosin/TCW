/**
 * Helfer admin (C7a): events, their days, shifts and availability windows.
 *
 * Edits that would change what registered helpers were told or hold are refused with a reason rather
 * than silently rewritten: a shift's time, a day's date, an event's mode, a window someone reported,
 * a limit below the helpers already in it. Raising a limit offers the free places to the reserve.
 * Lock order follows the member paths, per mode. Direct: a sign-up locks the shift, then its insert takes a
 * key-share lock on day and event; so the admin locks shifts first, then the day (no-key where it only
 * updates it), the event last. Collect: sign-up and planner lock the day, then the shift; the admin does
 * the same. Counts are taken after locking.
 */
import { sameWeekdayIn, type PlanDay, type PlanSlot } from "@tcw/shared";
import { sql } from "kysely";
import type { TcwDb } from "../../db/kysely.js";
import { ValidationError } from "../admin/errors.js";
import { capacityOf, lockScope, promoteInScope, type Trx } from "./registrations.js";
import { OCCUPYING } from "./transitions.js";

export { sameWeekdayIn };

const hhmm = (t: string): string => t.slice(0, 5);
const LIVE = ["registered", "waitlisted"] as const;

export interface AdminShift { id: number; label: string; starts: string; ends: string; min: number; max: number; sort: number; taken: number; waitlist: number; hasNeeds: boolean }
export interface AdminWindow { id: number; label: string; starts: string; ends: string; sort: number; used: number }
export interface AdminDay {
  id: number; day: string; need: number | null; taken: number; waitlist: number;
  registered: number; completed: number; notNeeded: number; noShow: number; cancelled: number;
  shifts: AdminShift[]; windows: AdminWindow[];
}
export interface AdminEvent {
  id: number; season: number; name: string; description: string; location: string; link: string; points: number; mode: "direct" | "collect";
  visible: boolean; cancelCutoffHours: number; signupsCloseAt: string | null; registrations: number; days: AdminDay[];
}

/** All events of a season with days, shifts, windows and how many helpers each holds. */
export async function adminEvents(db: TcwDb, season: number): Promise<AdminEvent[]> {
  const events = await db.selectFrom("event")
    .select(["id", "season", "name", "description", "location", "link", "points", "mode", "visible", "cancel_cutoff_hours", "signups_close_at",
      sql<number>`(SELECT count(*) FROM helfer.registration r WHERE r.event_id = event.id)::int`.as("registrations")])
    .where("season", "=", season).orderBy("name").execute();
  if (events.length === 0) return [];
  const ids = events.map((e) => e.id);
  const days = await db.selectFrom("event_day").select(["id", "event_id", sql<string>`to_char(day, 'YYYY-MM-DD')`.as("day"), "need",
    sql<number>`(SELECT count(*) FROM helfer.registration r WHERE r.day_id = event_day.id AND r.status IN (${sql.join(OCCUPYING)}))::int`.as("taken"),
    sql<number>`(SELECT count(*) FROM helfer.registration r WHERE r.day_id = event_day.id AND r.status = 'waitlisted')::int`.as("waitlist"),
    sql<number>`(SELECT count(*) FROM helfer.registration r WHERE r.day_id = event_day.id AND r.status = 'registered')::int`.as("registered"),
    sql<number>`(SELECT count(*) FROM helfer.registration r WHERE r.day_id = event_day.id AND r.status = 'completed')::int`.as("completed"),
    sql<number>`(SELECT count(*) FROM helfer.registration r WHERE r.day_id = event_day.id AND r.status = 'not_needed')::int`.as("notNeeded"),
    sql<number>`(SELECT count(*) FROM helfer.registration r WHERE r.day_id = event_day.id AND r.status = 'no_show')::int`.as("noShow"),
    sql<number>`(SELECT count(*) FROM helfer.registration r WHERE r.day_id = event_day.id AND r.status = 'cancelled')::int`.as("cancelled")])
    .where("event_id", "in", ids).orderBy("day").execute();
  const dayIds = days.map((d) => d.id);
  const shifts = dayIds.length === 0 ? [] : await db.selectFrom("shift").select(["id", "day_id", "label", "starts", "ends", "min", "max", "sort",
    sql<number>`(SELECT count(*) FROM helfer.registration r WHERE r.shift_id = shift.id AND r.status IN (${sql.join(OCCUPYING)}))::int`.as("taken"),
    sql<number>`(SELECT count(*) FROM helfer.registration r WHERE r.shift_id = shift.id AND r.status = 'waitlisted')::int`.as("waitlist"),
    sql<boolean>`EXISTS (SELECT 1 FROM helfer.shift_task_need n WHERE n.shift_id = shift.id)`.as("hasNeeds")])
    .where("day_id", "in", dayIds).orderBy("sort").orderBy("starts").execute();
  const windows = dayIds.length === 0 ? [] : await db.selectFrom("availability_window").select(["id", "day_id", "label", "starts", "ends", "sort",
    sql<number>`(SELECT count(*) FROM helfer.registration_window w WHERE w.window_id = availability_window.id)::int`.as("used")])
    .where("day_id", "in", dayIds).orderBy("sort").orderBy("starts").execute();
  return events.map((e) => ({
    id: e.id, season: e.season, name: e.name, description: e.description, location: e.location, link: e.link, points: Number(e.points),
    mode: e.mode as "direct" | "collect", visible: e.visible, cancelCutoffHours: e.cancel_cutoff_hours,
    signupsCloseAt: e.signups_close_at ? new Date(e.signups_close_at).toISOString() : null, registrations: e.registrations,
    days: days.filter((d) => d.event_id === e.id).map((d) => ({
      id: d.id, day: d.day, need: d.need, taken: d.taken, waitlist: d.waitlist,
      registered: d.registered, completed: d.completed, notNeeded: d.notNeeded, noShow: d.noShow, cancelled: d.cancelled,
      shifts: shifts.filter((s) => s.day_id === d.id).map((s) => ({
        id: s.id, label: s.label, starts: hhmm(s.starts), ends: hhmm(s.ends), min: s.min, max: s.max, sort: s.sort, taken: s.taken, waitlist: s.waitlist, hasNeeds: s.hasNeeds,
      })),
      windows: windows.filter((w) => w.day_id === d.id).map((w) => ({ id: w.id, label: w.label, starts: hhmm(w.starts), ends: hhmm(w.ends), sort: w.sort, used: w.used })),
    })),
  }));
}

export interface EventInput {
  id?: number; season: number; name: string; description?: string; location?: string; link?: string; points: number; mode: "direct" | "collect";
  visible: boolean; cancelCutoffHours: number; signupsCloseAt: Date | null;
}

function text(value: string | undefined, max: number, label: string, required = false): string {
  const t = (value ?? "").trim();
  // PostgreSQL text cannot hold NUL; refuse it here instead of a 500 from the driver.
  if (t.includes("\0")) throw new ValidationError(`${label}: ungültiges Zeichen.`);
  if ((required && t === "") || t.length > max) throw new ValidationError(`${label}: höchstens ${max} Zeichen${required ? ", nicht leer" : ""}.`);
  return t;
}

/** Creates (no id) or changes an event. The mode is fixed once anyone signed up. */
export async function saveEvent(db: TcwDb, input: EventInput): Promise<number> {
  if (input.mode !== "direct" && input.mode !== "collect") throw new ValidationError("Ungültiger Modus.");
  if (!(input.points >= 0 && input.points <= 20 && Number.isInteger(input.points * 2))) throw new ValidationError("Punkte: 0 bis 20 in halben Schritten.");
  if (!Number.isInteger(input.cancelCutoffHours) || input.cancelCutoffHours < 0 || input.cancelCutoffHours > 720) {
    throw new ValidationError("Abmeldefrist: 0 bis 720 Stunden.");
  }
  const season = await sql<{ year: number }>`SELECT year FROM core.season WHERE year = ${input.season}`.execute(db);
  if (season.rows.length === 0) throw new ValidationError("Diese Saison gibt es nicht.");
  const values = {
    season: input.season, name: text(input.name, 120, "Name", true), description: text(input.description, 2000, "Beschreibung"),
    location: text(input.location, 120, "Ort"),
    // A client that does not send the link (an admin tab from before it existed) keeps the stored one.
    ...(input.link === undefined ? {} : { link: linkOf(input.link) }), points: input.points, mode: input.mode, visible: input.visible,
    cancel_cutoff_hours: input.cancelCutoffHours, signups_close_at: input.signupsCloseAt,
  };
  if (input.id === undefined) return (await db.insertInto("event").values(values).returning("id").executeTakeFirstOrThrow()).id;
  const id = input.id;
  return db.transaction().execute(async (trx) => {
    const current = await trx.selectFrom("event").select(["mode", "season"]).where("id", "=", id).forUpdate().executeTakeFirst();
    if (!current) throw new ValidationError("Diesen Anlass gibt es nicht.");
    if (current.season !== input.season && (await trx.selectFrom("event_day").select("id").where("event_id", "=", id).limit(1).executeTakeFirst())) {
      throw new ValidationError("Die Saison lässt sich nicht mehr ändern: Der Anlass hat schon Tage.");
    }
    if (current.mode !== input.mode && (await hasRegistrations(trx, "event_id", id))) {
      throw new ValidationError("Der Modus lässt sich nicht mehr ändern: Es gibt schon Anmeldungen.");
    }
    await trx.updateTable("event").set({ ...values, updated_at: new Date() }).where("id", "=", id).execute();
    return id;
  });
}

async function hasRegistrations(trx: Trx | TcwDb, column: "event_id" | "day_id", id: number): Promise<boolean> {
  return (await trx.selectFrom("registration").select("id").where(column, "=", id).limit(1).executeTakeFirst()) !== undefined;
}

/** Only events nobody signed up for; otherwise hide them. */
export function deleteEvent(db: TcwDb, id: number): Promise<void> {
  return db.transaction().execute(async (trx) => {
    const event = await trx.selectFrom("event").select("mode").where("id", "=", id).executeTakeFirst();
    if (!event) throw new ValidationError("Diesen Anlass gibt es nicht.");
    const days = await trx.selectFrom("event_day").select("id").where("event_id", "=", id).orderBy("id").execute();
    await lockDaysForDelete(trx, event.mode, days.map((d) => d.id));
    await trx.selectFrom("event").select("id").where("id", "=", id).forUpdate().executeTakeFirst();
    if (await hasRegistrations(trx, "event_id", id)) throw new ValidationError("Anlass mit Anmeldungen: bitte ausblenden statt löschen.");
    const done = await trx.deleteFrom("event").where("id", "=", id).executeTakeFirst();
    if (done.numDeletedRows === 0n) throw new ValidationError("Diesen Anlass gibt es nicht.");
  });
}

/** Locks days and their shifts in the member order of the mode, before a delete cascades through them. */
async function lockDaysForDelete(trx: Trx, mode: string, dayIds: number[]): Promise<void> {
  if (dayIds.length === 0) return;
  const lockDays = () => trx.selectFrom("event_day").select("id").where("id", "in", dayIds).orderBy("id").forUpdate().execute();
  const lockShifts = () => trx.selectFrom("shift").select("id").where("day_id", "in", dayIds).orderBy("id").forUpdate().execute();
  if (mode === "direct") {
    await lockShifts();
    await lockDays();
  } else {
    await lockDays();
    await lockShifts();
  }
}

/** Collect mode: the day's capacity (need, or the sum of shift minimums) must still hold its helpers. */
export async function assertDayHolds(trx: Trx, dayId: number): Promise<void> {
  const taken = await count(trx, "day_id", dayId, OCCUPYING);
  if (taken > (await capacityOf(trx, { kind: "day", id: dayId }))) {
    throw new ValidationError(`An diesem Tag sind schon ${taken} Personen eingetragen; der Bedarf (oder die Summe der Minima) muss mindestens so gross sein.`);
  }
}

/** "" or a complete https address (the club website); stored normalised. */
function linkOf(value: string): string {
  const t = text(value, 2000, "Link");
  if (t === "") return t;
  if (!/^https:\/\//i.test(t)) {
    const otherScheme = /^[a-z]+:/i.test(t) && !/^https:/i.test(t);
    throw new ValidationError(otherScheme ? "Link: nur Adressen mit https://." : "Link: bitte die ganze Adresse angeben, mit https://.");
  }
  let url: URL;
  try { url = new URL(t); } catch { throw new ValidationError("Link: bitte die ganze Adresse angeben, mit https://."); }
  // "https://www.tcwaidberg.ch@other.example/" would lead elsewhere than it reads.
  if (url.username || url.password) throw new ValidationError("Link: keine Adresse mit @ vor dem Servernamen.");
  if (url.href.length > 500) throw new ValidationError("Link: höchstens 500 Zeichen.");
  return url.href;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Creates or changes a day. The date is fixed once anyone signed up (mails and reminders name it).
 * Collect mode: the need cannot drop below the helpers already in; raising it offers places to the reserve.
 */
function validDate(day: string): boolean {
  if (!DATE.test(day)) return false;
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day; // 2027-02-30 rolls over
}

function checkDay(input: Pick<PlanDay, "day" | "need">): void {
  if (!validDate(input.day)) throw new ValidationError("Ungültiges Datum.");
  if (input.need !== null && (!Number.isInteger(input.need) || input.need < 0 || input.need > 999)) throw new ValidationError("Bedarf: 0 bis 999.");
}

export async function saveDay(db: TcwDb, input: { id?: number; eventId: number; day: string; need: number | null }, now: Date): Promise<number> {
  checkDay(input);
  return db.transaction().execute(async (trx) => {
    const event = await trx.selectFrom("event").select(["id", "mode", "season"]).where("id", "=", input.eventId).executeTakeFirst();
    if (!event) throw new ValidationError("Diesen Anlass gibt es nicht.");
    if (Number(input.day.slice(0, 4)) !== event.season) throw new ValidationError(`Der Tag muss in der Saison ${event.season} liegen.`);
    const clash = await trx.selectFrom("event_day").select("id").where("event_id", "=", input.eventId).where("day", "=", input.day).executeTakeFirst();
    if (clash && clash.id !== input.id) throw new ValidationError("Diesen Tag gibt es beim Anlass schon.");
    if (input.id === undefined) {
      return (await trx.insertInto("event_day").values({ event_id: input.eventId, day: input.day, need: input.need }).returning("id").executeTakeFirstOrThrow()).id;
    }
    const id = input.id;
    await lockScope(trx, { kind: "day", id });
    const current = await trx.selectFrom("event_day").select([sql<string>`to_char(day, 'YYYY-MM-DD')`.as("day"), "event_id"]).where("id", "=", id).executeTakeFirstOrThrow();
    if (current.event_id !== input.eventId) throw new ValidationError("Dieser Tag gehört zu einem anderen Anlass.");
    if (current.day !== input.day && (await hasRegistrations(trx, "day_id", id))) {
      throw new ValidationError("Das Datum lässt sich nicht mehr ändern: Es gibt schon Anmeldungen. Bitte einen neuen Tag anlegen.");
    }
    await trx.updateTable("event_day").set({ day: input.day, need: input.need }).where("id", "=", id).execute();
    if (event.mode === "collect") await assertDayHolds(trx, id);
    if (event.mode === "collect") await promoteInScope(trx, { kind: "day", id }, now);
    return id;
  });
}

async function count(trx: Trx, column: "day_id" | "shift_id", id: number, statuses: readonly string[]): Promise<number> {
  const { n } = await trx.selectFrom("registration").select((eb) => eb.fn.countAll<number>().as("n"))
    .where(column, "=", id).where("status", "in", statuses as string[]).executeTakeFirstOrThrow();
  return Number(n);
}

/** Only days nobody signed up for. */
export function deleteDay(db: TcwDb, id: number): Promise<void> {
  return db.transaction().execute(async (trx) => {
    const day = await trx.selectFrom("event_day").innerJoin("event", "event.id", "event_day.event_id").select("event.mode")
      .where("event_day.id", "=", id).executeTakeFirst();
    if (!day) throw new ValidationError("Diesen Tag gibt es nicht.");
    await lockDaysForDelete(trx, day.mode, [id]);
    if (await hasRegistrations(trx, "day_id", id)) throw new ValidationError("Tag mit Anmeldungen kann nicht gelöscht werden.");
    await trx.deleteFrom("event_day").where("id", "=", id).execute();
  });
}

export interface ShiftInput { id?: number; dayId: number; label: string; starts: string; ends: string; min: number; max: number; sort?: number }

function checkLimits(input: Pick<ShiftInput, "min" | "max">): void {
  if (!Number.isInteger(input.min) || !Number.isInteger(input.max) || input.min < 0 || input.max < 1 || input.max > 99 || input.min > input.max) {
    throw new ValidationError("Minimum 0 bis Maximum, Maximum 1 bis 99.");
  }
}

function checkSlot(starts: string, ends: string): void {
  if (!TIME.test(starts) || !TIME.test(ends)) throw new ValidationError("Zeiten als HH:MM angeben.");
  if (ends <= starts) throw new ValidationError("Das Ende muss nach dem Anfang liegen (keine Schichten über Mitternacht).");
}

/**
 * Creates or changes a shift. With helpers in it the time is fixed and the limit cannot drop below
 * them; with task needs the limit comes from the needs (planner). Raising the limit promotes the reserve.
 */
export async function saveShift(db: TcwDb, input: ShiftInput, now: Date): Promise<number> {
  checkSlot(input.starts, input.ends);
  checkLimits(input);
  const values = { label: text(input.label, 60, "Bezeichnung", true), starts: input.starts, ends: input.ends, min: input.min, max: input.max, sort: input.sort ?? 0 };
  return db.transaction().execute(async (trx) => {
    const day = await trx.selectFrom("event_day").innerJoin("event", "event.id", "event_day.event_id").select(["event_day.id", "event.mode"])
      .where("event_day.id", "=", input.dayId).executeTakeFirst();
    if (!day) throw new ValidationError("Diesen Tag gibt es nicht.");
    const collect = day.mode === "collect";
    // Collect: day first (as sign-up and planner). Direct: the shift alone, as a sign-up does.
    if (collect) await lockScope(trx, { kind: "day", id: input.dayId });
    const id = input.id === undefined
      ? (await trx.insertInto("shift").values({ ...values, day_id: input.dayId }).returning("id").executeTakeFirstOrThrow()).id
      : await updateShift(trx, { ...input, id: input.id }, values);
    // Collect: shift minimums make up the day's capacity while it has no need of its own.
    if (collect) await assertDayHolds(trx, input.dayId);
    // The capacity a change frees lives on the shift in direct mode and on the day in collect mode.
    await promoteInScope(trx, collect ? { kind: "day", id: input.dayId } : { kind: "shift", id }, now);
    return id;
  });
}

/** Changes a shift under the rules above; the caller holds the day lock in collect mode. */
async function updateShift(trx: Trx, input: ShiftInput & { id: number }, values: { label: string; starts: string; ends: string; min: number; max: number; sort: number }): Promise<number> {
  const id = input.id;
  const current = await trx.selectFrom("shift").select(["day_id", "starts", "ends", "max",
    sql<boolean>`EXISTS (SELECT 1 FROM helfer.shift_task_need n WHERE n.shift_id = shift.id)`.as("hasNeeds")])
    .where("id", "=", id).forUpdate().executeTakeFirst();
  if (current?.day_id !== input.dayId) throw new ValidationError("Diese Schicht gibt es an diesem Tag nicht.");
  if (current.hasNeeds && current.max !== input.max) throw new ValidationError("Das Maximum ergibt sich aus dem Bedarf pro Aufgabe; bitte im Schichtplaner ändern.");
  const held = await heldIn(trx, id);
  if ((hhmm(current.starts) !== input.starts || hhmm(current.ends) !== input.ends) && held.live > 0) {
    throw new ValidationError("Die Zeit lässt sich nicht mehr ändern: Es sind schon Helfer eingetragen. Bitte eine neue Schicht anlegen.");
  }
  if (input.max < held.occupying) throw new ValidationError(`In dieser Schicht sind schon ${held.occupying} Personen; das Maximum muss mindestens so gross sein.`);
  await trx.updateTable("shift").set(values).where("id", "=", id).execute();
  return id;
}

/** Registrations in a shift, published or planned: live ones (incl. reserve) and those holding a place. */
async function heldIn(trx: Trx, shiftId: number): Promise<{ live: number; occupying: number; any: number }> {
  const row = await trx.selectFrom("registration").select([
    sql<number>`count(*) FILTER (WHERE status IN (${sql.join([...LIVE])}))::int`.as("live"),
    sql<number>`count(*) FILTER (WHERE status IN (${sql.join(OCCUPYING)}))::int`.as("occupying"),
    sql<number>`count(*)::int`.as("any"),
  ]).where((eb) => eb.or([eb("shift_id", "=", shiftId), eb("planned_shift_id", "=", shiftId)])).executeTakeFirstOrThrow();
  return row;
}

/** Only shifts nobody was ever in (history keeps the shift id). */
export function deleteShift(db: TcwDb, id: number, now: Date): Promise<void> {
  return db.transaction().execute(async (trx) => {
    const shift = await trx.selectFrom("shift").innerJoin("event_day", "event_day.id", "shift.day_id").innerJoin("event", "event.id", "event_day.event_id")
      .select(["shift.day_id", "event.mode"]).where("shift.id", "=", id).executeTakeFirst();
    if (!shift) throw new ValidationError("Diese Schicht gibt es nicht.");
    const collect = shift.mode === "collect";
    if (collect) await lockScope(trx, { kind: "day", id: shift.day_id });
    await lockScope(trx, { kind: "shift", id });
    if ((await heldIn(trx, id)).any > 0) throw new ValidationError("Schicht mit Anmeldungen kann nicht gelöscht werden.");
    await trx.deleteFrom("shift").where("id", "=", id).execute();
    if (collect) {
      await assertDayHolds(trx, shift.day_id);
      await promoteInScope(trx, { kind: "day", id: shift.day_id }, now);
    }
  });
}

/** Creates or changes an availability window (collect mode); its time is fixed once someone reported it. */
export async function saveWindow(db: TcwDb, input: { id?: number; dayId: number; label: string; starts: string; ends: string; sort?: number }): Promise<number> {
  checkSlot(input.starts, input.ends);
  const values = { label: text(input.label, 60, "Bezeichnung", true), starts: input.starts, ends: input.ends, sort: input.sort ?? 0 };
  return db.transaction().execute(async (trx) => {
    const day = await trx.selectFrom("event_day").innerJoin("event", "event.id", "event_day.event_id").select("event.mode")
      .where("event_day.id", "=", input.dayId).forUpdate("event_day").executeTakeFirst();
    if (!day) throw new ValidationError("Diesen Tag gibt es nicht.");
    if (day.mode !== "collect") throw new ValidationError("Zeitfenster gibt es nur bei Anlässen mit Verfügbarkeiten.");
    if (input.id === undefined) return (await trx.insertInto("availability_window").values({ ...values, day_id: input.dayId }).returning("id").executeTakeFirstOrThrow()).id;
    const id = input.id;
    const current = await trx.selectFrom("availability_window").select(["day_id", "starts", "ends",
      sql<number>`(SELECT count(*) FROM helfer.registration_window w WHERE w.window_id = availability_window.id)::int`.as("used")])
      .where("id", "=", id).executeTakeFirst();
    if (current?.day_id !== input.dayId) throw new ValidationError("Dieses Zeitfenster gibt es an diesem Tag nicht.");
    if ((hhmm(current.starts) !== input.starts || hhmm(current.ends) !== input.ends) && current.used > 0) {
      throw new ValidationError("Die Zeit lässt sich nicht mehr ändern: Helfer haben dieses Zeitfenster gemeldet.");
    }
    await trx.updateTable("availability_window").set(values).where("id", "=", id).execute();
    return id;
  });
}

export function deleteWindow(db: TcwDb, id: number): Promise<void> {
  return db.transaction().execute(async (trx) => {
    const w = await trx.selectFrom("availability_window").select("day_id").where("id", "=", id).executeTakeFirst();
    if (!w) throw new ValidationError("Dieses Zeitfenster gibt es nicht.");
    await lockScope(trx, { kind: "day", id: w.day_id });
    const used = await trx.selectFrom("registration_window").select("window_id").where("window_id", "=", id).limit(1).executeTakeFirst();
    if (used) throw new ValidationError("Helfer haben dieses Zeitfenster gemeldet; es kann nicht gelöscht werden.");
    await trx.deleteFrom("availability_window").where("id", "=", id).execute();
  });
}

/**
 * Copies an event into a season as a hidden draft: days, need, windows, shifts and their per-task needs
 * (which set the shift max, so all of them); no registrations, signups open. Each day goes to the nearest date with the same
 * weekday in the target season (at most 3 days off). Refuses a name the target season already has, and a day that would
 * leave the season (early January, late December).
 */
export function copyEvent(db: TcwDb, input: { fromEventId: number; season: number; name: string }): Promise<number> {
  const name = text(input.name, 120, "Name", true);
  return db.transaction().execute(async (trx) => {
    const from = await trx.selectFrom("event").selectAll().where("id", "=", input.fromEventId).executeTakeFirst();
    if (!from) throw new ValidationError("Diesen Anlass gibt es nicht.");
    if (!(await trx.selectFrom("season").select("year").where("year", "=", input.season).executeTakeFirst())) {
      throw new ValidationError("Diese Saison gibt es nicht.");
    }
    if (await trx.selectFrom("event").select("id").where("season", "=", input.season).where(sql<string>`lower(name)`, "=", name.toLowerCase()).executeTakeFirst()) {
      throw new ValidationError(`Einen Anlass „${name}“ gibt es in ${input.season} schon.`);
    }
    const { id } = await trx.insertInto("event").values({
      season: input.season, name, description: from.description, location: from.location, link: from.link, points: from.points, mode: from.mode,
      visible: false, cancel_cutoff_hours: from.cancel_cutoff_hours, signups_close_at: null,
    }).returning("id").executeTakeFirstOrThrow();
    const days = await trx.selectFrom("event_day").select(["id", "need", sql<string>`to_char(day, 'YYYY-MM-DD')`.as("day")])
      .where("event_id", "=", from.id).orderBy("day").execute();
    const taken = new Set<string>();
    for (const d of days) {
      const day = sameWeekdayIn(d.day, input.season);
      if (!day.startsWith(`${input.season}-`)) {
        throw new ValidationError(`Der Tag ${swissDate(d.day)} fiele auf ${swissDate(day)}, ausserhalb der Saison ${input.season}. Bitte leer beginnen.`);
      }
      // Across 29 February two weekly days can meet on one date.
      if (taken.has(day)) throw new ValidationError(`Zwei Tage fielen auf ${swissDate(day)}. Bitte leer beginnen.`);
      taken.add(day);
      const { id: dayId } = await trx.insertInto("event_day").values({ event_id: id, day, need: d.need }).returning("id").executeTakeFirstOrThrow();
      const windows = await trx.selectFrom("availability_window").select(["label", "starts", "ends", "sort"]).where("day_id", "=", d.id).execute();
      if (windows.length > 0) await trx.insertInto("availability_window").values(windows.map((w) => ({ ...w, day_id: dayId }))).execute();
      const shifts = await trx.selectFrom("shift").select(["id", "label", "starts", "ends", "min", "max", "sort"]).where("day_id", "=", d.id).orderBy("id").execute();
      for (const { id: oldShift, ...s } of shifts) {
        const { id: shiftId } = await trx.insertInto("shift").values({ ...s, day_id: dayId }).returning("id").executeTakeFirstOrThrow();
        const needs = await trx.selectFrom("shift_task_need").select(["task_id", "count"]).where("shift_id", "=", oldShift).execute();
        if (needs.length > 0) await trx.insertInto("shift_task_need").values(needs.map((n) => ({ shift_id: shiftId, task_id: n.task_id, count: n.count }))).execute();
      }
    }
    return id;
  });
}

const swissDate = (iso: string): string =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("de-CH", { weekday: "short", day: "numeric", month: "numeric", year: "numeric", timeZone: "UTC" });

function slotValues(slot: PlanSlot, sort: number, dayId: number) {
  checkSlot(slot.starts, slot.ends);
  return { day_id: dayId, sort, label: text(slot.label, 60, "Bezeichnung", true), starts: slot.starts, ends: slot.ends };
}

async function insertPlanDay(trx: Trx, eventId: number, event: EventInput, day: PlanDay): Promise<void> {
  checkDay(day);
  if (Number(day.day.slice(0, 4)) !== event.season) throw new ValidationError("Tag ausserhalb der gewählten Saison.");
  if (event.mode === "direct" && (day.windows.length || day.need !== null)) {
    throw new ValidationError("Zeitfenster und Tagesbedarf gehören zum Modus Verfügbarkeit.");
  }
  const capacity = event.mode === "direct" ? day.shifts.length : day.need ?? day.shifts.reduce((sum, s) => sum + s.min, 0);
  if (event.visible && !capacity) throw new ValidationError(`${swissDate(day.day)}: Schichten oder Helferbedarf fehlen.`);
  const { id } = await trx.insertInto("event_day").values({ event_id: eventId, day: day.day, need: day.need }).returning("id").executeTakeFirstOrThrow();
  if (day.windows.length) {
    await trx.insertInto("availability_window").values(day.windows.map((w, i) => slotValues(w, i, id))).execute();
  }
  for (const [sort, shift] of day.shifts.entries()) {
    checkLimits(shift);
    const values = { ...slotValues(shift, sort, id), min: shift.min, max: shift.max };
    const added = await trx.insertInto("shift").values(values).returning("id").executeTakeFirstOrThrow();
    if (shift.sourceShiftId === undefined) continue;
    // The original task breakdown, never registrations or assignments, follows the shift.
    const needs = await trx.selectFrom("shift_task_need").select(["task_id", "count"]).where("shift_id", "=", shift.sourceShiftId).execute();
    if (needs.reduce((n, item) => n + item.count, 0) !== shift.max) {
      throw new ValidationError("Der Aufgabenbedarf der Vorlage hat sich geändert. Bitte die Vorlage neu laden.");
    }
    await trx.insertInto("shift_task_need").values(needs.map((n) => ({ ...n, shift_id: added.id }))).execute();
  }
}

/** Create only. A member must never see an event with a partially saved schedule. */
export async function createEventPlan(db: TcwDb, event: EventInput, days: PlanDay[]): Promise<number> {
  if (event.id !== undefined) throw new ValidationError("Nur neue Anlässe können angelegt werden.");
  if (event.visible && !days.length) throw new ValidationError("Zum Veröffentlichen fehlt ein Einsatztag.");
  if (new Set(days.map((d) => d.day)).size !== days.length) throw new ValidationError("Jeden Einsatztag nur einmal angeben.");
  const name = text(event.name, 120, "Name", true);
  return db.transaction().execute(async (trx) => {
    // Serialise retries and simultaneous submissions of the same name.
    await sql`SELECT pg_advisory_xact_lock(${event.season}::int, hashtext(lower(${name})))`.execute(trx);
    const duplicate = await trx.selectFrom("event").select("id").where("season", "=", event.season)
      .where(sql<boolean>`lower(name) = lower(${name})`).executeTakeFirst();
    if (duplicate) throw new ValidationError(`Einen Anlass „${name}“ gibt es in ${event.season} schon.`);
    const id = await saveEvent(trx, event);
    for (const day of days) await insertPlanDay(trx, id, event, day);
    return id;
  });
}
