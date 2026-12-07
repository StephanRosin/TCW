/**
 * "Dringend": an event is urgent if a shift (direct mode) or a day (collect mode, against its need)
 * is still below its minimum and starts within the next `weeks` (default 6). Urgent events are listed first.
 */
import { sql } from "kysely";
import type { TcwDb } from "../../db/kysely.js";
import { OCCUPYING } from "./transitions.js";

export async function urgentEventIds(db: TcwDb, now: Date, weeks = 6): Promise<number[]> {
  const occupying = sql.join(OCCUPYING.map((s) => sql.lit(s)));
  const { rows } = await sql<{ id: number }>`
    SELECT DISTINCT e.id FROM helfer.event e
      JOIN helfer.event_day d ON d.event_id = e.id
      JOIN helfer.shift s ON s.day_id = d.id
     WHERE (d.day + s.starts) AT TIME ZONE 'Europe/Zurich' > ${now}
       AND (d.day + s.starts) AT TIME ZONE 'Europe/Zurich' <= ${now}::timestamptz + make_interval(weeks => ${weeks})
       AND CASE e.mode
         WHEN 'direct' THEN (SELECT count(*) FROM helfer.registration r WHERE r.shift_id = s.id AND r.status IN (${occupying})) < s.min
         ELSE (SELECT count(*) FROM helfer.registration r WHERE r.day_id = d.id AND r.status IN (${occupying}))
              < coalesce(d.need, (SELECT sum(x.min) FROM helfer.shift x WHERE x.day_id = d.id))
       END
     ORDER BY e.id`.execute(db);
  return rows.map((r) => r.id);
}
