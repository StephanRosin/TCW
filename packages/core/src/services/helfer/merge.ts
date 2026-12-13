/**
 * Helper data when two persons are merged (C7d): registrations, their links and queued mails move to the
 * surviving person. Where both hold the same place (the same shift, or the same day of a collect event),
 * the better status wins: an outcome that earns points, then a place, then the reserve, then "no show".
 * The other one becomes `cancelled` without a mail (it is the same human), with a history note; a place
 * it held goes to the reserve as usual. Caller holds both person rows locked (`mergePersons`).
 */
import { ConflictError } from "../admin/errors.js";
import type { TcwDb } from "../../db/kysely.js";
import { lockScope, promoteInScope, writeHistory, type Scope, type Trx } from "./registrations.js";
import { OCCUPYING, type Status } from "./transitions.js";

const RANK: Record<Status, number> = { completed: 6, not_needed: 5, registered: 4, waitlisted: 3, no_show: 2, cancelled: 1 };

/**
 * For changes to whole persons (merge, anonymisation) under the exclusive persons lock. Sign-ups, status
 * changes, planner and moves wait on that lock; shift and day edits do not, and they lock their scope before
 * touching registrations. So lock the scopes of the persons' live registrations first too (direct shifts, then
 * collect days, each in id order), then the rows.
 */
export async function lockScopesOf(trx: Trx, personIds: number[]): Promise<void> {
  const scopes = await trx.selectFrom("registration").innerJoin("event", "event.id", "registration.event_id")
    .select(["registration.shift_id", "registration.day_id", "event.mode"])
    .where("registration.person_id", "in", personIds).where("registration.status", "<>", "cancelled").execute();
  const shifts = [...new Set(scopes.filter((s) => s.mode === "direct" && s.shift_id !== null).map((s) => s.shift_id!))].sort((a, b) => a - b);
  const days = [...new Set(scopes.filter((s) => s.mode === "collect").map((s) => s.day_id))].sort((a, b) => a - b);
  for (const id of shifts) await lockScope(trx, { kind: "shift", id });
  for (const id of days) await lockScope(trx, { kind: "day", id });
}

interface Twin { id: number; status: string; shift_id: number | null; planned_shift_id: number | null; waitlisted_at: Date | null }

/**
 * Whether the merged-away person's registration `a` beats the survivor's `b`. Status first; on a tie what the
 * helper was told (a published shift, then a planned one), then the earlier reserve place; else the survivor's.
 */
function better(a: Twin, b: Twin): boolean {
  const rank = RANK[a.status as Status] - RANK[b.status as Status];
  if (rank !== 0) return rank > 0;
  for (const told of [(r: Twin) => r.shift_id !== null, (r: Twin) => r.planned_shift_id !== null]) {
    if (told(a) !== told(b)) return told(a);
  }
  if (a.waitlisted_at && b.waitlisted_at) return a.waitlisted_at < b.waitlisted_at;
  return false;
}

/** Nach der Auflösung identischer Buchungen nur neu entstehende Überschneidungen prüfen. */
async function checkMergedShifts(trx: TcwDb | Trx, fromId: number, intoId: number): Promise<void> {
  const shifts = await trx.selectFrom("registration")
    .innerJoin("shift", "shift.id", "registration.shift_id")
    .innerJoin("event_day", "event_day.id", "shift.day_id")
    .select(["registration.person_id", "event_day.day", "shift.label", "shift.starts", "shift.ends"])
    .where("registration.person_id", "in", [fromId, intoId])
    .where("registration.status", "in", ["registered", "waitlisted"])
    .orderBy("event_day.day").orderBy("shift.starts").execute();
  const describe = (s: typeof shifts[number]) => `${s.label} (${s.starts.slice(0, 5)}–${s.ends.slice(0, 5)})`;
  const existing = shifts.filter((s) => s.person_id === intoId);
  for (const shift of shifts.filter((s) => s.person_id === fromId)) {
    const clash = existing.find((s) => s.day === shift.day && s.starts < shift.ends && s.ends > shift.starts);
    if (clash) throw new ConflictError(`Überschneidung am ${shift.day}: ${describe(shift)} und ${describe(clash)}. Bitte zuerst die Einteilung klären.`);
  }
}

export async function moveHelferData(trx: TcwDb | Trx, fromId: number, intoId: number, actor: { adminId?: number; now: Date }): Promise<void> {
  await lockScopesOf(trx as Trx, [fromId, intoId]);
  const regs = await trx.selectFrom("registration").innerJoin("event", "event.id", "registration.event_id")
    .select(["registration.id", "registration.person_id", "registration.status", "registration.shift_id", "registration.day_id", "registration.task_id",
      "registration.planned_shift_id", "registration.waitlisted_at", "event.mode"])
    .where("registration.person_id", "in", [fromId, intoId]).where("registration.status", "<>", "cancelled")
    .orderBy("registration.id").forUpdate("registration").execute();
  const mine = regs.filter((r) => r.person_id === fromId);
  const theirs = regs.filter((r) => r.person_id === intoId);
  const freed: Scope[] = [];
  const who = actor.adminId === undefined ? { kind: "system" as const } : { kind: "admin" as const, adminId: actor.adminId };
  for (const r of mine) {
    const twin = theirs.find((t) => t.day_id === r.day_id && (r.mode === "collect" || (t.shift_id !== null && t.shift_id === r.shift_id)));
    if (!twin) continue;
    const loser = better(r, twin) ? twin : r;
    const winner = loser === r ? twin : r;
    await trx.updateTable("registration").set({ status: "cancelled", planned_shift_id: null, planned_task_id: null, updated_at: actor.now })
      .where("id", "=", loser.id).execute();
    await writeHistory(trx as Trx, {
      registrationId: loser.id, now: actor.now, actor: who, from: loser.status as Status, to: "cancelled",
      shiftId: loser.shift_id, taskId: loser.task_id, detail: `Personen zusammengeführt, gilt Anmeldung ${winner.id}`,
    });
    theirs.splice(theirs.indexOf(twin), 1, winner);
    if (OCCUPYING.includes(loser.status as Status)) {
      freed.push(loser.mode === "direct" && loser.shift_id !== null ? { kind: "shift", id: loser.shift_id } : { kind: "day", id: loser.day_id });
    }
  }
  await checkMergedShifts(trx, fromId, intoId);
  await trx.updateTable("registration").set({ person_id: intoId }).where("person_id", "=", fromId).execute();
  // Links for a registration (manage, not_me) follow it; identity links (device, address, recovery) die with the person.
  await trx.updateTable("member_token").set({ person_id: intoId }).where("person_id", "=", fromId).where("registration_id", "is not", null).execute();
  // One reminder per person and day: the surviving one's stays.
  await trx.deleteFrom("mail_outbox").where("person_id", "=", fromId).where("kind", "=", "reminder")
    .where("day", "in", trx.selectFrom("mail_outbox").select("day").where("person_id", "=", intoId).where("kind", "=", "reminder")).execute();
  await trx.updateTable("mail_outbox").set({ person_id: intoId }).where("person_id", "=", fromId).execute();
  for (const scope of freed) {
    await lockScope(trx as Trx, scope);
    await promoteInScope(trx as Trx, scope, actor.now);
  }
}
