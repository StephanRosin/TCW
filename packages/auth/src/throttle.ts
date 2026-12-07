import type { AuthDb } from "./context.js";

/**
 * Counts one hit for `key` in the current fixed window and returns the hits so far, this one included.
 * Atomic (upsert), so parallel requests cannot slip past the count.
 */
export async function countHit(db: AuthDb, now: Date, key: string, windowMs: number): Promise<number> {
  const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const { hits } = await db
    .insertInto("throttle")
    .values({ key, window_start: windowStart, hits: 1 })
    .onConflict((oc) => oc.columns(["key", "window_start"]).doUpdateSet((eb) => ({ hits: eb("throttle.hits", "+", 1) })))
    .returning("hits")
    .executeTakeFirstOrThrow();
  return hits;
}
