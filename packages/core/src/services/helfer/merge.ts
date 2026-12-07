/**
 * Helper data when two persons are merged (C7d): registrations, their links and queued mails move to the
 * surviving person. Where both hold the same place (the same shift, or the same day of a collect event),
 * the better status wins: an outcome that earns points, then a place, then the reserve, then "no show".
 * The other one becomes `cancelled` without a mail (it is the same human), with a history note; a place
 * it held goes to the reserve as usual. Caller holds both person rows locked (`mergePersons`).
 */
import type { TcwDb } from "../../db/kysely.js";
import { lockScope, promoteInScope, writeHistory, type Scope, type Trx } from "./registrations.js";
import { OCCUPYING, type Status } from "./transitions.js";

const RANK: Record<Status, number> = { completed: 6, not_needed: 5, registered: 4, waitlisted: 3, no_show: 2, cancelled: 1 };

export async function moveHelferData(trx: TcwDb | Trx, fromId: number, intoId: number, actor: { adminId?: number; now: Date }): Promise<void> {
  // Sign-ups, status changes, planner and moves wait on the persons lock the caller holds. A shift edit
  // promoting a reserve does not: shortcut: merge vs. a simultaneous shift edit may deadlock, PostgreSQL then
  // aborts one cleanly and the admin repeats it; lock the scopes first if merges ever become frequent.
  const regs = await trx.selectFrom("registration").innerJoin("event", "event.id", "registration.event_id")
    .select(["registration.id", "registration.person_id", "registration.status", "registration.shift_id", "registration.day_id", "registration.task_id", "event.mode"])
    .where("registration.person_id", "in", [fromId, intoId]).where("registration.status", "<>", "cancelled")
    .orderBy("registration.id").forUpdate("registration").execute();
  const mine = regs.filter((r) => r.person_id === fromId);
  const theirs = regs.filter((r) => r.person_id === intoId);
  const freed: Scope[] = [];
  const who = actor.adminId === undefined ? { kind: "system" as const } : { kind: "admin" as const, adminId: actor.adminId };
  for (const r of mine) {
    const twin = theirs.find((t) => t.day_id === r.day_id && (r.mode === "collect" || (t.shift_id !== null && t.shift_id === r.shift_id)));
    if (!twin) continue;
    // Ties keep the surviving person's own registration.
    const loser = RANK[r.status as Status] > RANK[twin.status as Status] ? twin : r;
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
