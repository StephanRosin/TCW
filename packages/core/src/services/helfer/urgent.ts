/**
 * "Dringend": an event is urgent if a shift (direct mode) or a day (collect mode, against its need)
 * is still below its minimum and starts within the next `weeks` (default 6), and sign-up is still open.
 * Urgent events are listed first.
 */
import { sql } from "kysely";
import type { TcwDb } from "../../db/kysely.js";
import { OCCUPYING } from "./transitions.js";

export async function urgentEventIds(db: TcwDb, now: Date, weeks = 6): Promise<number[]> {
  const occupying = sql.join(OCCUPYING.map((s) => sql.lit(s)));
  const until = sql`${now}::timestamptz + make_interval(weeks => ${weeks})`;
  // Collect mode counts per day against its need; shifts may not exist yet (planned later).
  const { rows } = await sql<{ id: number }>`
    SELECT e.id FROM helfer.event e
      JOIN helfer.event_day d ON d.event_id = e.id
      JOIN helfer.shift s ON s.day_id = d.id
     WHERE e.mode = 'direct' AND (e.signups_close_at IS NULL OR e.signups_close_at > ${now})
       AND (d.day + s.starts) AT TIME ZONE 'Europe/Zurich' > ${now}
       AND (d.day + s.starts) AT TIME ZONE 'Europe/Zurich' <= ${until}
       AND (SELECT count(*) FROM helfer.registration r WHERE r.shift_id = s.id AND r.status IN (${occupying})) < s.min
    UNION
    SELECT e.id FROM helfer.event e
      JOIN helfer.event_day d ON d.event_id = e.id
     WHERE e.mode = 'collect' AND (e.signups_close_at IS NULL OR e.signups_close_at > ${now})
       AND d.day::timestamp AT TIME ZONE 'Europe/Zurich' > ${now}
       AND d.day::timestamp AT TIME ZONE 'Europe/Zurich' <= ${until}
       AND (SELECT count(*) FROM helfer.registration r WHERE r.day_id = d.id AND r.status IN (${occupying}))
           < coalesce(d.need, (SELECT sum(x.min) FROM helfer.shift x WHERE x.day_id = d.id))
     ORDER BY id`.execute(db);
  return rows.map((r) => r.id);
}
