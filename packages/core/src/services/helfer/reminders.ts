/**
 * Reminder two days before (C4b). An hourly job queues, from 08:00 Zurich time, one reminder per person
 * for the day two days ahead (Zurich calendar, so DST does not shift it); the unique index on
 * (person, day) makes repeated runs harmless. Only registered places count, no reserve or cancelled
 * entries, and only visible events. The worker lists all that day's shifts with a manage link each.
 */
import { sql } from "kysely";
import type { TcwDb } from "../../db/kysely.js";

const ZONE = "Europe/Zurich";
/** No reminders queued before this hour (Zurich), so nobody gets one at midnight. */
const FROM_HOUR = 8;

/** Queues the reminders that are due at `now`. Returns how many were new. */
export async function queueReminders(db: TcwDb, now: Date): Promise<number> {
  const result = await sql`
    INSERT INTO helfer.mail_outbox (kind, person_id, day, created_at, send_by, next_attempt_at)
    SELECT DISTINCT 'reminder', r.person_id, d.day, ${now}::timestamptz,
           (d.day::timestamp AT TIME ZONE ${ZONE}), ${now}::timestamptz
    FROM helfer.registration r
    JOIN helfer.event_day d ON d.id = r.day_id
    JOIN helfer.event e ON e.id = d.event_id
    WHERE r.status = 'registered' AND e.visible
      AND extract(hour FROM ${now}::timestamptz AT TIME ZONE ${ZONE}) >= ${FROM_HOUR}
      AND d.day = (${now}::timestamptz AT TIME ZONE ${ZONE})::date + 2
    ON CONFLICT (person_id, day) WHERE kind = 'reminder' DO NOTHING`.execute(db);
  return Number(result.numAffectedRows ?? 0);
}
