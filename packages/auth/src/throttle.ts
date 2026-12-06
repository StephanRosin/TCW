import type { AuthDb } from "./context.js";

/**
 * Counts one hit for `key` in the current fixed window and says whether the limit is exceeded.
 * Atomic (upsert), so parallel requests cannot slip past the count.
 */
export async function overLimit(db: AuthDb, now: Date, key: string, limit: number, windowMs: number): Promise<boolean> {
  const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const { hits } = await db
    .insertInto("throttle")
    .values({ key, window_start: windowStart, hits: 1 })
    .onConflict((oc) => oc.columns(["key", "window_start"]).doUpdateSet((eb) => ({ hits: eb("throttle.hits", "+", 1) })))
    .returning("hits")
    .executeTakeFirstOrThrow();
  return hits > limit;
}
