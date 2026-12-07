/**
 * Status transitions of a helper registration: the single source for who may move which status
 * where. Every status change goes through `canTransition` in `changeStatus` (registrations.ts); the table is also
 * printed in docs/platform/c2-helfer-domain.md.
 */
export const STATUSES = ["registered", "waitlisted", "cancelled", "completed", "not_needed", "no_show"] as const;
export type Status = (typeof STATUSES)[number];
export type ActorKind = "member" | "admin" | "system";

/** Confirmed outcomes: set by admins after the event; any helper admin may correct them. */
export const OUTCOMES: readonly Status[] = ["completed", "not_needed", "no_show"];
/** Statuses that take a place in a shift or on a day. */
export const OCCUPYING: readonly Status[] = ["registered", "completed", "not_needed", "no_show"];
/** Statuses that earn the event's points. */
export const COUNTS_AS_DONE: readonly Status[] = ["completed", "not_needed"];

/**
 * from → to → who may do it. Missing entries are forbidden.
 * - member: cancel own registration (until the cutoff, checked in the service) and leave the reserve list.
 * - system: automatic promotion from the reserve list; ends reserve entries when the event is over;
 *   cancels on "Das war ich nicht" (a single-use link from the confirmation mail).
 * - admin: everything an organiser needs, incl. manual promotion and outcomes after the event.
 */
export const TRANSITIONS: Readonly<Record<Status, Partial<Record<Status, readonly ActorKind[]>>>> = {
  // system → cancelled: "Das war ich nicht" from the confirmation mail, also after the member cutoff.
  registered: { cancelled: ["member", "admin", "system"], completed: ["admin"], not_needed: ["admin"], no_show: ["admin"] },
  // Reserve entries never earn points: they are promoted first or end with the event.
  waitlisted: { registered: ["system", "admin"], cancelled: ["member", "admin", "system"] },
  cancelled: { registered: ["admin"] },
  // Outcomes: corrections between them and back to "registered", by any helper admin.
  completed: { registered: ["admin"], not_needed: ["admin"], no_show: ["admin"] },
  not_needed: { registered: ["admin"], completed: ["admin"], no_show: ["admin"] },
  no_show: { registered: ["admin"], completed: ["admin"], not_needed: ["admin"] },
};

export function canTransition(from: Status, to: Status, actor: ActorKind): boolean {
  return TRANSITIONS[from][to]?.includes(actor) ?? false;
}
