/**
 * Club people (module "persons"): list, merge, and the Fairgate contact import (C1).
 *
 * The Fairgate export has no contact id and one name column ("Last, First"), so matching is by
 * email first, then by the order-independent name key. Only unambiguous cases are applied
 * automatically; everything else is listed as "decide" and only created when the admin ticks it.
 * The import never deletes and never renames; running it twice changes nothing the second time.
 * Persons it creates carry `imported_at`; only those can later be merged into another person.
 */
import { sql } from "kysely";
import readXlsxFile from "read-excel-file/node";
import { cleanPlayerName, playerNameKey } from "@tcw/shared";
import type { TcwDb } from "../../db/kysely.js";
import { currentSeason } from "../roster.js";
import { ValidationError } from "./errors.js";
import { moveHelferData } from "../helfer/merge.js";
import { ANONYMISED } from "../helfer/privacy.js";

/** Serialises imports and merges, so two admins cannot create the same person twice. */
const PERSONS_LOCK = 72_390_030;
const MAX_ROWS = 5000;
const NAME_COLUMN = "Kontakte";
const EMAIL_COLUMN = "Primäre E-Mail";
const EMAIL = /^[^@\s]+@[^@\s]+$/;

export interface FairgateContact {
  /** Row in the sheet (1 = header), shown to the admin and used to tick "decide" rows. */
  row: number;
  /** "First Last", as the club data spells names. */
  name: string;
  email: string | null;
  /** Raw cell had a part in parentheses (household entries). */
  parenthesis: boolean;
  /** Raw cell had an address that is not one. */
  badEmail: boolean;
}

export type ImportAction = "known" | "link" | "create" | "decide";

export interface ImportRow {
  row: number;
  name: string;
  email: string | null;
  action: ImportAction;
  /** link: the person the address is added to; decide: the persons with the same name. */
  persons: Array<{ id: number; name: string }>;
  reason: string | null;
}

/** The admin's choice for "decide" rows: create a new person, or add the address to the one same-name person. */
export interface ImportChoices {
  create: readonly number[];
  link: readonly number[];
}

export interface ImportResult {
  linked: number;
  created: number;
}

export interface PersonRow {
  id: number;
  name: string;
  emails: string[];
  /** Team assignments in the current season. */
  teams: number;
  /** Only a person created by the import, without any team (any season) and registry link, may be merged away. */
  mergeable: boolean;
  /** False once anonymised: such a person is neither merged away nor a merge target. */
  active: boolean;
  /** No team ever and no registry link, not yet anonymised: Auskunft and anonymisation happen here. */
  anonymisable: boolean;
}

/** Taken by the import, merges and createPlayer: a person created meanwhile is seen, not doubled. */
export async function lockPersons(trx: TcwDb): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(${PERSONS_LOCK})`.execute(trx);
}

/** Taken by helper sign-ups: they run side by side, but never during an import or a merge. */
export async function lockPersonsShared(trx: TcwDb): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock_shared(${PERSONS_LOCK})`.execute(trx);
}

/** "Muster, Hans (Familie)" → "Hans Muster". */
function displayName(raw: string): string {
  const cleaned = cleanPlayerName(raw.replace(/\s+/g, " "));
  const comma = cleaned.indexOf(",");
  if (comma < 0) return cleaned;
  return `${cleaned.slice(comma + 1).trim()} ${cleaned.slice(0, comma).trim()}`.trim();
}

/** Reads the first sheet of a Fairgate contact export; keeps only name and email (data minimisation). */
export async function parseFairgateContacts(file: Buffer): Promise<FairgateContact[]> {
  let sheets: Awaited<ReturnType<typeof readXlsxFile>>;
  try {
    sheets = await readXlsxFile(file);
  } catch (error) {
    console.error("Fairgate-Import: Datei nicht lesbar:", error);
    throw new ValidationError("Die Datei ist keine lesbare Excel-Datei (.xlsx).");
  }
  const [header, ...rows] = sheets[0]?.data ?? [];
  const nameAt = header?.indexOf(NAME_COLUMN) ?? -1;
  const emailAt = header?.indexOf(EMAIL_COLUMN) ?? -1;
  if (nameAt < 0 || emailAt < 0) {
    throw new ValidationError(`Spalten „${NAME_COLUMN}“ und „${EMAIL_COLUMN}“ fehlen: bitte den Kontakt-Export aus Fairgate verwenden.`);
  }
  if (rows.length > MAX_ROWS) throw new ValidationError(`Zu viele Zeilen (höchstens ${MAX_ROWS}).`);
  const contacts: FairgateContact[] = [];
  rows.forEach((cells, index) => {
    const raw = String(cells[nameAt] ?? "").trim();
    const name = displayName(raw);
    // Nothing usable as a name (e.g. only "," or a bracket): not a contact.
    if (name === "") return;
    const rawEmail = String(cells[emailAt] ?? "").trim().toLowerCase();
    const valid = EMAIL.test(rawEmail);
    contacts.push({
      row: index + 2,
      name,
      email: valid ? rawEmail : null,
      parenthesis: raw.includes("("),
      badEmail: rawEmail !== "" && !valid,
    });
  });
  return contacts;
}

export interface Snapshot {
  persons: Map<number, { name: string; emails: string[] }>;
  /** Address → its persons (families share one address). */
  owner: Map<string, number[]>;
}

/** Call inside a transaction (repeatable read or the persons lock), so both reads see the same state. */
export async function snapshot(db: TcwDb): Promise<Snapshot> {
  const persons = new Map((await db.selectFrom("person").select(["id", "name"]).execute()).map((p) => [p.id, { name: p.name, emails: [] as string[] }]));
  const owner = new Map<string, number[]>();
  for (const e of await db.selectFrom("person_email").select(["email", "person_id"]).orderBy("person_id").execute()) {
    owner.set(e.email, [...(owner.get(e.email) ?? []), e.person_id]);
    persons.get(e.person_id)?.emails.push(e.email);
  }
  return { persons, owner };
}

const countBy = (values: Array<string | null>): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const v of values) if (v !== null) counts.set(v, (counts.get(v) ?? 0) + 1);
  return counts;
};

interface Context {
  current: Snapshot;
  keysInFile: Map<string, number>;
  emailsInFile: Map<string, number>;
}

/** Why a contact cannot be applied automatically; empty = unambiguous. */
function reasonsFor(c: FairgateContact, key: string, ids: number[], { current, keysInFile, emailsInFile }: Context): string[] {
  const reasons: string[] = [];
  if (key === "") reasons.push("Name nicht vergleichbar");
  if (c.parenthesis) reasons.push("Klammerzusatz im Namen");
  if (c.badEmail) reasons.push("ungültige E-Mail-Adresse");
  else if (!c.email) reasons.push("keine E-Mail-Adresse");
  if (key !== "" && (keysInFile.get(key) ?? 0) > 1) reasons.push("Name mehrfach in der Datei");
  if (c.email && (emailsInFile.get(c.email) ?? 0) > 1) reasons.push("E-Mail mehrfach in der Datei");
  if (ids.length > 1) reasons.push("mehrere Personen mit diesem Namen");
  if (ids.length === 1 && current.persons.get(ids[0]!)!.emails.length > 0) reasons.push("Person hat schon eine andere E-Mail-Adresse");
  return reasons;
}

/** What the import would do with each contact, given the persons and addresses in the database. */
export function planImport(contacts: FairgateContact[], current: Snapshot): ImportRow[] {
  const byKey = new Map<string, number[]>();
  for (const [id, p] of current.persons) {
    const key = playerNameKey(p.name);
    byKey.set(key, [...(byKey.get(key) ?? []), id]);
  }
  const keysInFile = countBy(contacts.map((c) => playerNameKey(c.name)));
  const emailsInFile = countBy(contacts.map((c) => c.email));
  const context: Context = { current, keysInFile, emailsInFile };

  return contacts.map((c): ImportRow => {
    const key = playerNameKey(c.name);
    // Names without latin letters or digits have an empty key: never matched by name.
    const ids = key === "" ? [] : byKey.get(key) ?? [];
    const persons = ids.map((id) => ({ id, name: current.persons.get(id)!.name }));
    const row = (action: ImportAction, reason: string | null = null, shown = persons): ImportRow =>
      ({ row: c.row, name: c.name, email: c.email, action, persons: shown, reason });

    const owners = c.email ? current.owner.get(c.email) ?? [] : [];
    const sameName = owners.filter((id) => key !== "" && playerNameKey(current.persons.get(id)!.name) === key);
    if (sameName.length > 0) return row("known", null, sameName.map((id) => ({ id, name: current.persons.get(id)!.name })));
    // Nobody carries this name, but the address is known: the contact was merged into (or renamed as)
    // its owner, as before shared addresses. Listing it as "unklar" would invite a duplicate.
    if (owners.length > 0 && ids.length === 0) return row("known", null, owners.map((id) => ({ id, name: current.persons.get(id)!.name })));
    // Someone with this name exists and the address belongs to someone else: a family member (link) or a
    // namesake. Never decided automatically.
    if (owners.length > 0) {
      const names = owners.map((id) => current.persons.get(id)!.name).join(", ");
      return row("decide", [`Adresse gehört schon: ${names}`, ...reasonsFor(c, key, ids, context)].join(", "));
    }
    if (!c.email && !c.badEmail && ids.length === 1) return row("known");

    const reasons = reasonsFor(c, key, ids, context);
    if (reasons.length > 0) return row("decide", reasons.join(", "));
    return ids.length === 1 ? row("link") : row("create");
  });
}

export async function previewImport(db: TcwDb, file: Buffer): Promise<ImportRow[]> {
  const contacts = await parseFairgateContacts(file);
  return planImport(contacts, await db.transaction().setIsolationLevel("repeatable read").execute(snapshot));
}

/**
 * Applies the import. The plan is recomputed here from the parsed file, not taken from the browser:
 * `choices` only says what happens to "decide" rows; a link choice is honoured only where the row
 * has an address and exactly one same-name person.
 */
export function applyImport(db: TcwDb, contacts: FairgateContact[], choices: ImportChoices): Promise<ImportResult> {
  const create = new Set(choices.create);
  const link = new Set(choices.link);
  return db.transaction().execute(async (trx) => {
    await lockPersons(trx);
    const plan = planImport(contacts, await snapshot(trx));
    const result: ImportResult = { linked: 0, created: 0 };
    for (const r of plan) {
      const linkChosen = r.action === "decide" && link.has(r.row) && r.persons.length === 1;
      if ((r.action === "link" || linkChosen) && r.email) {
        // Shared addresses are fine (families); the same person and address twice is skipped.
        const added = await trx.insertInto("person_email").values({ email: r.email, person_id: r.persons[0]!.id })
          .onConflict((oc) => oc.doNothing()).executeTakeFirst();
        result.linked += Number(added.numInsertedOrUpdatedRows ?? 0);
      } else if (r.action === "create" || (r.action === "decide" && create.has(r.row))) {
        const { id } = await trx.insertInto("person").values({ name: r.name, imported_at: new Date() }).returning("id").executeTakeFirstOrThrow();
        if (r.email) await trx.insertInto("person_email").values({ email: r.email, person_id: id }).onConflict((oc) => oc.doNothing()).execute();
        result.created++;
      }
    }
    return result;
  });
}

export async function listPersons(db: TcwDb): Promise<PersonRow[]> {
  const season = await currentSeason(db);
  const rows = await db.selectFrom("person as p")
    .select((eb) => [
      "p.id", "p.name", "p.registry_id", "p.imported_at", "p.kind", "p.active",
      eb.selectFrom("team_assignment as a").select((e) => e.fn.countAll<number>().as("n")).whereRef("a.person_id", "=", "p.id").where("a.season", "=", season).as("teams"),
      eb.selectFrom("team_assignment as a").select((e) => e.fn.countAll<number>().as("n")).whereRef("a.person_id", "=", "p.id").as("ever"),
    ])
    .orderBy("p.name").orderBy("p.id")
    .execute();
  const emails = new Map<number, string[]>();
  for (const e of await db.selectFrom("person_email").select(["email", "person_id"]).orderBy("email").execute()) {
    emails.set(e.person_id, [...(emails.get(e.person_id) ?? []), e.email]);
  }
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    emails: emails.get(r.id) ?? [],
    teams: Number(r.teams ?? 0),
    mergeable: r.active && (r.imported_at !== null || r.kind === "guest") && r.registry_id === null && Number(r.ever ?? 0) === 0,
    active: r.active,
    // Data protection: only persons whose data lives here alone (no team ever, no registry link).
    anonymisable: r.registry_id === null && Number(r.ever ?? 0) === 0 && !(r.name === ANONYMISED && !r.active),
  }));
}

/**
 * Merges `fromId` into `intoId`: the addresses move, `fromId` is deleted. Only a person created by
 * the import, without teams and registry link, may go, because roster ids are referenced outside this
 * database (public /api/teams, Helferpunkte); the surviving id is always the other one.
 */
export async function mergePersons(db: TcwDb, fromId: number, intoId: number, by: { adminId?: number; now?: Date } = {}): Promise<void> {
  if (fromId === intoId) throw new ValidationError("Eine Person kann nicht mit sich selbst zusammengeführt werden.");
  await db.transaction().execute(async (trx) => {
    await lockPersons(trx);
    // Row locks as in the player writes: a team added to `fromId` meanwhile waits and then fails.
    const both = await trx.selectFrom("person").select(["id", "registry_id", "imported_at", "kind", "active"]).where("id", "in", [fromId, intoId]).orderBy("id").forUpdate().execute();
    const from = both.find((p) => p.id === fromId);
    const into = both.find((p) => p.id === intoId);
    if (!from || !into) throw new ValidationError("Diese Person gibt es nicht.");
    // An anonymised person must neither take over data nor hand it on.
    if (!from.active || !into.active) throw new ValidationError("Anonymisierte Personen können nicht zusammengeführt werden.");
    const assigned = await trx.selectFrom("team_assignment").select("id").where("person_id", "=", fromId).executeTakeFirst();
    // A guest (C3) never has a team or registry link: merging it into the member who later shows up is the point.
    if ((from.imported_at === null && from.kind !== "guest") || from.registry_id !== null || assigned) {
      throw new ValidationError("Nur importierte Personen oder Gäste ohne Team und ohne Spielerregister können in eine andere übergehen.");
    }
    // Registrations, tokens and queued mails go along; on the same place the better status wins (helfer/merge.ts).
    await moveHelferData(trx, fromId, intoId, { adminId: by.adminId, now: by.now ?? new Date() });
    // An address both already have (guest and member on one family address) is kept once, with the
    // earlier confirmation of either.
    await sql`UPDATE person_email i SET verified_at = least(i.verified_at, f.verified_at)
      FROM person_email f WHERE i.person_id = ${intoId} AND f.person_id = ${fromId} AND f.email = i.email`.execute(trx);
    await trx.deleteFrom("person_email").where("person_id", "=", fromId)
      .where("email", "in", trx.selectFrom("person_email").select("email").where("person_id", "=", intoId)).execute();
    await trx.updateTable("person_email").set({ person_id: intoId }).where("person_id", "=", fromId).execute();
    // Verified devices move along (a device that knows both keeps one link).
    await trx.deleteFrom("device_person").where("person_id", "=", fromId)
      .where("device_id", "in", trx.selectFrom("device_person").select("device_id").where("person_id", "=", intoId)).execute();
    await trx.updateTable("device_person").set({ person_id: intoId }).where("person_id", "=", fromId).execute();
    await trx.deleteFrom("person").where("id", "=", fromId).execute();
    // A member merged into a guest record: the survivor is a club member now.
    if (from.kind === "member" && into.kind === "guest") await trx.updateTable("person").set({ kind: "member" }).where("id", "=", intoId).execute();
  });
}
