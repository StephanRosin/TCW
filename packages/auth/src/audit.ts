import type { Actor, AuthDb } from "./context.js";

/** Appends one audit row. Never pass tokens or passkey material in `detail`. */
export async function audit(db: AuthDb, now: Date, actor: Actor, action: string, target?: string, detail = ""): Promise<void> {
  await db
    .insertInto("audit")
    .values({ at: now, actor_user_id: actor.userId, actor: actor.label, action, target: target ?? null, ip: actor.ip ?? null, detail })
    .execute();
}
