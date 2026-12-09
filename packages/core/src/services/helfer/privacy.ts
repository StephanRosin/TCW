/**
 * Data protection requests (C7e, revDSG): what the club holds about one person, and anonymisation.
 * Anonymising keeps the person row (id) and its registrations, so earned helper points stay counted, but
 * removes everything that identifies the human: name, addresses, notes, devices, links, queued mails,
 * identity audit and throttle counters. Live registrations on days not yet over are cancelled first (their
 * reserve moves up). Persons on a team or in the player registry are refused: their data comes from
 * Fairgate and Swiss Tennis and is handled there.
 */
import { sql } from "kysely";
import type { TcwDb } from "../../db/kysely.js";
import { ValidationError } from "../admin/errors.js";
import { lockPersons } from "../admin/persons-admin.js";
import { lockScopesOf } from "./merge.js";
import { changeStatusIn } from "./registrations.js";
import { COUNTS_AS_DONE, type Status } from "./transitions.js";

export const ANONYMISED = "Anonymisiert";

export interface PersonData {
  person: { id: number; name: string; kind: string; active: boolean; importedAt: string | null; language: string };
  emails: { email: string; source: string; verifiedAt: string | null }[];
  teams: { season: number; team: string }[];
  /** points: the event's points on the first registration that earns them (once per event, as on the points page). */
  registrations: { id: number; event: string; day: string; shift: string | null; task: string | null; status: string; note: string; signupEmail: string | null; points: number }[];
  history: { registrationId: number; at: string; from: string | null; to: string; detail: string }[];
  devices: number;
  identityAudit: { at: string; action: string; ip: string | null; detail: string }[];
  /** Mails queued or sent to the person (kind and times; the content is not stored). */
  mails: { kind: string; to: string | null; createdAt: string; sentAt: string | null }[];
}

const iso = (d: Date | string | null): string | null => (d === null ? null : new Date(d).toISOString());

/** Auskunft: everything stored about one person in the shared database (not the Helferpunkte app). */
export async function personData(db: TcwDb, personId: number): Promise<PersonData> {
  const p = await db.selectFrom("person").select(["id", "name", "kind", "active", "imported_at", "language"]).where("id", "=", personId).executeTakeFirst();
  if (!p) throw new ValidationError("Diese Person gibt es nicht.");
  const emails = await db.selectFrom("person_email").select(["email", "source", "verified_at"]).where("person_id", "=", personId).orderBy("email").execute();
  const teams = await db.selectFrom("team_assignment").innerJoin("team", "team.id", "team_assignment.team_id")
    .select(["team_assignment.season", "team.gender", "team.category", "team.liga"]).where("team_assignment.person_id", "=", personId)
    .orderBy("team_assignment.season").execute();
  const regs = await db.selectFrom("registration").innerJoin("event", "event.id", "registration.event_id")
    .innerJoin("event_day", "event_day.id", "registration.day_id")
    .leftJoin("shift", "shift.id", "registration.shift_id").leftJoin("task", "task.id", "registration.task_id")
    .select(["registration.id", "event.name as event", "event.points", sql<string>`to_char(event_day.day, 'YYYY-MM-DD')`.as("day"),
      "shift.label", "shift.starts", "shift.ends", "task.name as task", "registration.status", "registration.note", "registration.signup_email", "registration.event_id"])
    .where("registration.person_id", "=", personId).orderBy("event_day.day").orderBy("registration.id").execute();
  const history = regs.length === 0 ? [] : await db.selectFrom("registration_history")
    .select(["registration_id", "at", "from_status", "to_status", "detail"])
    .where("registration_id", "in", regs.map((r) => r.id)).orderBy("id").execute();
  const devices = await db.selectFrom("device_person").select((eb) => eb.fn.countAll<number>().as("n")).where("person_id", "=", personId).executeTakeFirstOrThrow();
  const mails = await db.selectFrom("mail_outbox").select(["kind", "to_email", "created_at", "sent_at"])
    .where((eb) => eb.or([eb("person_id", "=", personId), eb("registration_id", "in", regs.length > 0 ? regs.map((r) => r.id) : [0])]))
    .orderBy("id").execute();
  const earned = new Set<number>();
  const pointsOf = (r: { status: string; event_id: number; points: number }): number => {
    if (!COUNTS_AS_DONE.includes(r.status as Status) || earned.has(r.event_id)) return 0;
    earned.add(r.event_id);
    return Number(r.points);
  };
  const audit = await db.selectFrom("identity_audit").select(["at", "action", "ip", "detail"]).where("person_id", "=", personId).orderBy("id").execute();
  return {
    person: { id: p.id, name: p.name, kind: p.kind, active: p.active, importedAt: iso(p.imported_at), language: p.language },
    emails: emails.map((e) => ({ email: e.email, source: e.source, verifiedAt: iso(e.verified_at) })),
    teams: teams.map((t) => ({ season: t.season, team: [t.gender, t.category, t.liga].filter(Boolean).join(" ") })),
    registrations: regs.map((r) => ({
      id: r.id, event: r.event, day: r.day, shift: r.label ? `${r.label} ${String(r.starts).slice(0, 5)}–${String(r.ends).slice(0, 5)}` : null,
      task: r.task, status: r.status, note: r.note, signupEmail: r.signup_email,
      points: pointsOf(r),
    })),
    history: history.map((h) => ({ registrationId: h.registration_id, at: iso(h.at)!, from: h.from_status, to: h.to_status, detail: h.detail })),
    devices: Number(devices.n),
    identityAudit: audit.map((a) => ({ at: iso(a.at)!, action: a.action, ip: a.ip, detail: a.detail })),
    mails: mails.map((m) => ({ kind: m.kind, to: m.to_email, createdAt: iso(m.created_at)!, sentAt: iso(m.sent_at) })),
  };
}

/** Löschbegehren: anonymises one person; returns how many live registrations were cancelled. */
export function anonymisePerson(db: TcwDb, input: { personId: number; adminId: number; now: Date }): Promise<{ cancelled: number }> {
  return db.transaction().execute(async (trx) => {
    // Exclusive like a merge: no sign-up, status change or import for anyone meanwhile.
    await lockPersons(trx);
    const p = await trx.selectFrom("person").select(["id", "registry_id", "name", "active"]).where("id", "=", input.personId).forUpdate().executeTakeFirst();
    if (!p) throw new ValidationError("Diese Person gibt es nicht.");
    if (p.name === ANONYMISED && !p.active) throw new ValidationError("Diese Person ist schon anonymisiert.");
    const team = await trx.selectFrom("team_assignment").select("id").where("person_id", "=", input.personId).executeTakeFirst();
    if (p.registry_id !== null || team) {
      throw new ValidationError("Spieler mit Team oder Spielerregister werden in Fairgate und bei Swiss Tennis gelöscht, nicht hier.");
    }
    await lockScopesOf(trx, [input.personId]);
    const live = await trx.selectFrom("registration").innerJoin("event_day", "event_day.id", "registration.day_id").select("registration.id")
      .where("registration.person_id", "=", input.personId).where("registration.status", "in", ["registered", "waitlisted"])
      .where(sql<boolean>`event_day.day >= (${input.now}::timestamptz AT TIME ZONE 'Europe/Zurich')::date`).orderBy("registration.id").execute();
    for (const r of live) {
      await changeStatusIn(trx, { registrationId: r.id, to: "cancelled", actor: { kind: "admin", adminId: input.adminId }, now: input.now, detail: "Daten auf Wunsch gelöscht" });
    }
    const emails = (await trx.selectFrom("person_email").select("email").where("person_id", "=", input.personId).execute()).map((e) => e.email);
    const regIds = trx.selectFrom("registration").select("id").where("person_id", "=", input.personId);
    // Queued mails (including the cancel mails just queued: there is no address left to send them to).
    await trx.deleteFrom("mail_outbox").where((eb) => eb.or([eb("person_id", "=", input.personId), eb("registration_id", "in", regIds)])).execute();
    await trx.deleteFrom("member_token").where("person_id", "=", input.personId).execute();
    await trx.deleteFrom("device_person").where("person_id", "=", input.personId).execute();
    await trx.deleteFrom("identity_audit").where("person_id", "=", input.personId).execute();
    if (emails.length > 0) {
      await trx.deleteFrom("pending_guest").where("email", "in", emails).execute();
      for (const e of emails) {
        const suffix = `:email:${e}`;
        await trx.deleteFrom("throttle").where(sql<boolean>`right(key, ${suffix.length}) = ${suffix}`).execute();
      }
    }
    await trx.deleteFrom("throttle").where(sql<boolean>`right(key, ${`:person:${input.personId}`.length}) = ${`:person:${input.personId}`}`).execute();
    await trx.deleteFrom("person_email").where("person_id", "=", input.personId).execute();
    await trx.updateTable("registration").set({ note: "", signup_email: null }).where("person_id", "=", input.personId).execute();
    await trx.updateTable("person").set({ name: ANONYMISED, active: false, imported_at: null, language: "de" }).where("id", "=", input.personId).execute();
    return { cancelled: live.length };
  });
}
