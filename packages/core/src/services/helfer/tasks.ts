/**
 * Task catalogue (C6b): Bar, Grill, Spielleitung … reusable across events and seasons, plus how many
 * helpers each shift needs per task. Deactivated tasks stay on past assignments but cannot be planned.
 */
import type { TcwDb } from "../../db/kysely.js";
import { ValidationError } from "../admin/errors.js";
import { assertDayHolds } from "./events.js";
import type { Trx } from "./registrations.js";

export interface Task { id: number; name: string; description: string; colour: string | null; active: boolean; sort: number }

export function listTasks(db: TcwDb): Promise<Task[]> {
  return db.selectFrom("task").select(["id", "name", "description", "colour", "active", "sort"]).orderBy("sort").orderBy("name").execute();
}

/** Creates (no id) or changes a task. Names are unique. */
export async function saveTask(db: TcwDb, input: { id?: number; name: string; description?: string; colour?: string | null; active?: boolean; sort?: number }): Promise<number> {
  const name = input.name.trim();
  if (name === "" || name.length > 60) throw new ValidationError("Bitte einen Namen mit höchstens 60 Zeichen angeben.");
  const clash = await db.selectFrom("task").select("id").where("name", "=", name).executeTakeFirst();
  if (clash && clash.id !== input.id) throw new ValidationError("Diese Aufgabe gibt es schon.");
  const values = {
    name, description: input.description?.trim() ?? "", colour: input.colour ?? null, active: input.active ?? true, sort: input.sort ?? 0,
  };
  if (input.id === undefined) return (await db.insertInto("task").values(values).returning("id").executeTakeFirstOrThrow()).id;
  const done = await db.updateTable("task").set(values).where("id", "=", input.id).executeTakeFirst();
  if (done.numUpdatedRows === 0n) throw new ValidationError("Diese Aufgabe gibt es nicht.");
  return input.id;
}

/** Replaces a shift's task needs; the shift's `max` becomes their sum when there are any. */
export function setShiftNeeds(db: TcwDb, shiftId: number, needs: { taskId: number; count: number }[]): Promise<void> {
  return db.transaction().execute((trx) => setShiftNeedsIn(trx, shiftId, needs));
}

/** setShiftNeeds inside the caller's transaction (copyNeeds changes all shifts or none). */
async function setShiftNeedsIn(trx: Trx, shiftId: number, needs: { taskId: number; count: number }[]): Promise<void> {
  if (new Set(needs.map((n) => n.taskId)).size !== needs.length || needs.some((n) => !Number.isInteger(n.count) || n.count < 1 || n.count > 99)) {
    throw new ValidationError("Jede Aufgabe einmal, mit 1 bis 99 Personen.");
  }
  const shift = await trx.selectFrom("shift").innerJoin("event_day", "event_day.id", "shift.day_id").innerJoin("event", "event.id", "event_day.event_id")
    .select(["shift.id", "shift.min", "shift.day_id", "event.mode"]).where("shift.id", "=", shiftId).forUpdate("shift").executeTakeFirst();
  if (!shift) throw new ValidationError("Diese Schicht gibt es nicht.");
  // Needs belong to the planner (collect mode); a direct shift's max is set in "Anlässe" and promotes its reserve there.
  if (shift.mode !== "collect") throw new ValidationError("Bedarf pro Aufgabe gibt es nur bei Anlässen mit Verfügbarkeiten.");
  // Per task too: a task with planned helpers cannot shrink below them or disappear.
  const planned = await trx.selectFrom("registration").select(["planned_task_id", (eb) => eb.fn.countAll<number>().as("n")])
    .where("status", "=", "registered").where("planned_shift_id", "=", shiftId).where("planned_task_id", "is not", null)
    .groupBy("planned_task_id").execute();
  for (const p of planned) {
    if ((needs.find((x) => x.taskId === p.planned_task_id)?.count ?? 0) < p.n) {
      throw new ValidationError("Für eine Aufgabe sind schon mehr Personen eingeteilt; bitte zuerst umplanen.");
    }
  }
  await trx.deleteFrom("shift_task_need").where("shift_id", "=", shiftId).execute();
  if (needs.length === 0) return;
  const tasks = await trx.selectFrom("task").select("id").where("id", "in", needs.map((n) => n.taskId)).where("active", "=", true).execute();
  if (tasks.length !== needs.length) throw new ValidationError("Eine gewählte Aufgabe gibt es nicht oder sie ist deaktiviert.");
  await trx.insertInto("shift_task_need").values(needs.map((n) => ({ shift_id: shiftId, task_id: n.taskId, count: n.count }))).execute();
  const max = needs.reduce((sum, n) => sum + n.count, 0);
  const { n } = await trx.selectFrom("registration").select((eb) => eb.fn.countAll<number>().as("n")).where("status", "=", "registered")
    .where((eb) => eb.or([eb("shift_id", "=", shiftId), eb("planned_shift_id", "=", shiftId)])).executeTakeFirstOrThrow();
  if (n > max) throw new ValidationError(`In dieser Schicht sind schon ${n} Personen; der Bedarf muss mindestens so gross sein.`);
  await trx.updateTable("shift").set({ max, min: Math.min(shift.min, max) }).where("id", "=", shiftId).execute();
  // A lower minimum shrinks the day's capacity while the day has no need of its own (an overbooked day keeps its needs editable).
  if (max < shift.min) await assertDayHolds(trx, shift.day_id);
}

/**
 * "Bedarf von einem anderen Tag übernehmen": copies the task needs shift by shift, matched by start, end
 * and label. Returns how many shifts got needs; shifts without a match are left alone. One transaction:
 * a shift that refuses its needs leaves the whole day unchanged.
 */
export async function copyNeeds(db: TcwDb, fromDayId: number, toDayId: number): Promise<number> {
  if (fromDayId === toDayId) throw new ValidationError("Bitte einen anderen Tag wählen.");
  return db.transaction().execute(async (trx) => {
    // Shifts locked in id order, as everywhere two shifts are held at once.
    const shiftsOf = (dayId: number) => trx.selectFrom("shift").select(["id", "label", "starts", "ends"]).where("day_id", "=", dayId).orderBy("id").execute();
    const [from, to] = [await shiftsOf(fromDayId), await shiftsOf(toDayId)];
    let copied = 0;
    for (const target of to) {
      const source = from.find((s) => s.starts === target.starts && s.ends === target.ends && s.label === target.label);
      if (!source) continue;
      const needs = await trx.selectFrom("shift_task_need").innerJoin("task", "task.id", "shift_task_need.task_id")
        .select(["shift_task_need.task_id", "shift_task_need.count"]).where("shift_id", "=", source.id).where("task.active", "=", true).execute();
      if (needs.length === 0) continue;
      await setShiftNeedsIn(trx, target.id, needs.map((n) => ({ taskId: n.task_id, count: n.count })));
      copied++;
    }
    return copied;
  });
}
