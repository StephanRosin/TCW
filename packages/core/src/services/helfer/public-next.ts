/** The next helper event for the public start page: id, name, first coming day and its time span. No persons. */
import { sql } from "kysely";
import type { NextHelferEvent } from "@tcw/shared";
import type { TcwDb } from "../../db/kysely.js";
import { ZONE } from "./identity.js";

export async function nextHelferEvent(db: TcwDb, now: Date): Promise<NextHelferEvent | null> {
  const row = await db.selectFrom("event_day")
    .innerJoin("event", "event.id", "event_day.event_id")
    .leftJoin("shift", "shift.day_id", "event_day.id")
    .select([
      "event.id", "event.name", "event_day.day",
      sql<string | null>`to_char(min(shift.starts), 'HH24:MI')`.as("from"),
      sql<string | null>`to_char(max(shift.ends), 'HH24:MI')`.as("to"),
    ])
    .where("event.visible", "=", true)
    // Only a day the helper app shows (member-views.ts): a direct day needs a shift, a collect day does not.
    .where((eb) => eb.or([
      eb("event.mode", "=", "collect"),
      eb.exists(eb.selectFrom("shift as s").select(sql.lit(1).as("one")).whereRef("s.day_id", "=", "event_day.id")),
    ]))
    .where(sql<boolean>`event_day.day >= (${now}::timestamptz AT TIME ZONE ${ZONE})::date`)
    .groupBy(["event.id", "event.name", "event_day.id", "event_day.day"])
    .orderBy("event_day.day").orderBy("event.id")
    .limit(1)
    .executeTakeFirst();
  return row ?? null;
}
