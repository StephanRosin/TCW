/**
 * Zentrales Spieler-Register: kanonische Identität, Profil-URL, Klassierung und
 * TCW-Mitgliedschaft je Spieler. Imports befüllen es per UPSERT (mytennis-ID
 * first, ersatzweise Namensschlüssel); Verlinkungen und der Admin-Team-Picker
 * lösen darüber auf. Siehe docs/superpowers/specs/2026-07-03-player-registry-design.md.
 */
import { cleanPlayerName, parseMyTennisId, playerNameKey, safeExternalUrl } from "@tcw/shared";
import { sql } from "kysely";
import { sqliteNow, type TcwDb } from "../db/kysely.js";

export interface RegistryUpsert {
  name: string;
  url?: string | null;
  klassierung?: string | null;
  /** The ranking is a snapshot (tournament entry): it only fills an empty one, never replaces the current value. */
  klassierungIfEmpty?: boolean;
  license?: string | null;
  member?: boolean;
  memberSource?: "roster" | "ic-home" | "admin";
}

export interface RegistryMember {
  id: number;
  displayName: string;
  klassierung: string | null;
  profileUrl: string | null;
}

interface Row {
  id: number;
  mytennis_id: string | null;
  is_tcw_member: number;
  member_source: string | null;
  display_name: string;
}

/** Findet eine bestehende Zeile: zuerst per mytennis_id, sonst per name_key. */
async function findExisting(db: TcwDb, mytennisId: string | null, nameKey: string): Promise<Row | undefined> {
  const columns = ["id", "mytennis_id", "is_tcw_member", "member_source", "display_name"] as const;
  if (mytennisId) {
    const byId = await db.selectFrom("player_registry").select(columns).where("mytennis_id", "=", mytennisId).executeTakeFirst();
    if (byId) return byId;
  }
  // SQLite walked the name_key index, i.e. the lowest id came first.
  return db
    .selectFrom("player_registry")
    .select(columns)
    .where("mytennis_id", "is", null)
    .where("name_key", "=", nameKey)
    .orderBy("id")
    .limit(1)
    .executeTakeFirst();
}

/** Ein Name ist "echt" (kein Namensschlüssel-Fallback), wenn er sich von seinem eigenen normalisierten Schlüssel unterscheidet. */
function isRealName(name: string): boolean {
  return name.trim() !== playerNameKey(name);
}

/**
 * Bestimmt die zu speichernde member_source nach den drei Regeln:
 * - admin-Sperre: bisherige Quelle bleibt unangetastet.
 * - jemand wird neu Mitglied (0 -> 1): Quelle des Inputs übernehmen.
 * - sonst: bisherige Quelle beibehalten (Fallback auf Input-Quelle nur, falls es noch keine bisherige Zeile/Quelle gibt).
 */
function resolveMemberSource(
  memberLocked: boolean,
  wantMember: number,
  keepMember: number,
  existingSource: string | null | undefined,
  inputSource: string | null | undefined,
): string | null {
  if (memberLocked) return existingSource ?? null;
  const becomingMember = wantMember && !keepMember;
  if (becomingMember) return inputSource ?? null;
  return existingSource ?? (wantMember ? (inputSource ?? null) : null);
}

/**
 * Legt einen Spieler an oder aktualisiert ihn (Merge per mytennis_id, sonst per Namensschlüssel).
 * Gibt die `player_registry.id` der ein- bzw. aktualisierten Zeile zurück, damit Aufrufer
 * (z. B. der Team-Picker) die Zeile ohne separaten Lookup referenzieren können.
 */
export async function upsertPlayer(db: TcwDb, input: RegistryUpsert): Promise<number> {
  // Look-up and write must not interleave with another async registry write, or both would insert.
  if (db.isTransaction) return upsertPlayerLocked(db, input);
  return db.transaction().execute((trx) => upsertPlayerLocked(trx, input));
}

/** Advisory lock key that serialises registry upserts on PostgreSQL. */
const REGISTRY_LOCK = 72_390_002;

async function upsertPlayerLocked(db: TcwDb, input: RegistryUpsert): Promise<number> {
  // READ COMMITTED does not stop a second inserter.
  await sql`SELECT pg_advisory_xact_lock(${REGISTRY_LOCK})`.execute(db);
  const nameKey = playerNameKey(input.name);
  if (nameKey === "") return 0; // leerer Name: keine Zeile angelegt, 0 als "kein Treffer"-Sentinel
  const url = safeExternalUrl(input.url ?? null) || null;
  const mytennisId = parseMyTennisId(url);
  const existing = await findExisting(db, mytennisId, nameKey);

  // Mitgliedschaft: Imports degradieren nie; admin-Quelle gewinnt.
  const wantMember = input.member ? 1 : 0;
  const keepMember = existing?.is_tcw_member ?? 0;
  const memberLocked = existing?.member_source === "admin";
  const isMember = memberLocked ? keepMember : Math.max(keepMember, wantMember);
  const memberSource = resolveMemberSource(memberLocked, wantMember, keepMember, existing?.member_source, input.memberSource);

  const cleanName = cleanPlayerName(input.name);
  if (existing) {
    // Ein Namensschlüssel (oder sonst ein schwacher Name) darf einen bereits vorhandenen
    // echten Anzeigenamen nie überschreiben — nur ein echter Name aktualisiert display_name.
    // Bei Mitgliedern gilt der Kadername; Importe ("Nachname Vorname") lassen ihn stehen.
    const keepsMemberName = existing.is_tcw_member === 1 && !input.member;
    const displayName = isRealName(cleanName) && !keepsMemberName ? cleanName : existing.display_name;
    await db
      .updateTable("player_registry")
      .set({
        mytennis_id: sql`coalesce(${mytennisId}, mytennis_id)`,
        name_key: nameKey,
        display_name: displayName,
        profile_url: sql`coalesce(${url}, profile_url)`,
        klassierung: input.klassierungIfEmpty
          ? sql`coalesce(klassierung, ${input.klassierung ?? null})`
          : sql`coalesce(${input.klassierung ?? null}, klassierung)`,
        license_number: sql`coalesce(${input.license ?? null}, license_number)`,
        is_tcw_member: isMember,
        member_source: memberSource,
        updated_at: sqliteNow(),
      })
      .where("id", "=", existing.id)
      .execute();
    return existing.id;
  }

  const { id } = await db
    .insertInto("player_registry")
    .values({
      mytennis_id: mytennisId,
      name_key: nameKey,
      display_name: cleanName,
      profile_url: url,
      klassierung: input.klassierung ?? null,
      license_number: input.license ?? null,
      is_tcw_member: isMember,
      member_source: memberSource,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return id;
}

/** Namens-only-Auflösung. null bei fehlend ODER mehrdeutig (mehrere IDs auf einen name_key). */
export async function resolveUrlByNameKey(db: TcwDb, nameKey: string): Promise<string | null> {
  if (nameKey === "") return null;
  const hits = await db
    .selectFrom("player_registry")
    .select("profile_url")
    .distinct()
    .where("name_key", "=", nameKey)
    .where("profile_url", "is not", null)
    .execute();
  return hits.length === 1 ? hits[0]!.profile_url : null;
}

/** Register-id für einen Namensschlüssel – nur bei GENAU einem Treffer, sonst null (weicher Link). */
export async function registryIdForKey(db: TcwDb, nameKey: string): Promise<number | null> {
  if (nameKey === "") return null;
  const rows = await db.selectFrom("player_registry").select("id").where("name_key", "=", nameKey).execute();
  return rows.length === 1 ? rows[0]!.id : null;
}

/**
 * Bulk-Auflösung Anzeigenamen -> URL (nur eindeutige Treffer), als name_key-Map. Eine Abfrage für alle
 * Namen: einzeln waren es beim Waidcup mehrere hundert, rund 90 ms pro Aufruf.
 */
export async function resolveUrlsForNames(db: TcwDb, names: string[]): Promise<Record<string, string>> {
  const keys = [...new Set(names.map((name) => playerNameKey(name)).filter((key) => key !== ""))];
  if (keys.length === 0) return {};
  const rows = await db
    .selectFrom("player_registry")
    .select(["name_key", "profile_url"])
    .distinct()
    .where("name_key", "in", keys)
    .where("profile_url", "is not", null)
    .orderBy("name_key")
    .execute();
  const urls = new Map<string, string[]>();
  for (const row of rows) urls.set(row.name_key, [...(urls.get(row.name_key) ?? []), row.profile_url!]);
  const map: Record<string, string> = {};
  for (const [key, found] of urls) if (found.length === 1 && found[0]) map[key] = found[0];
  return map;
}

/**
 * Setzt die TCW-Mitgliedschaft eines Spielers und erzwingt member_source = 'admin'.
 * Admin ist die stärkste Stufe — Imports können sie nicht überschreiben.
 */
export async function setMembership(db: TcwDb, id: number, isMember: boolean): Promise<void> {
  await db
    .updateTable("player_registry")
    .set({ is_tcw_member: isMember ? 1 : 0, member_source: "admin", updated_at: sqliteNow() })
    .where("id", "=", id)
    .execute();
}

/** LIKE pattern: PostgreSQL treats a backslash as escape character, so a literal one is doubled. */
export function likePattern(pattern: string): string {
  return pattern.replaceAll("\\", "\\\\");
}

/**
 * Listet nur TCW-Mitglieder (is_tcw_member = 1), alphabetisch sortiert nach Anzeigenamen.
 * Optional: Filterung nach Namensteil (case-insensitive LIKE).
 */
export async function listMembers(db: TcwDb, opts: { query?: string; limit?: number } = {}): Promise<RegistryMember[]> {
  const like = opts.query && opts.query.trim() !== "" ? `%${opts.query.trim().toLowerCase()}%` : null;
  let query = db
    .selectFrom("player_registry")
    .select(["id", "display_name", "klassierung", "profile_url"])
    .where("is_tcw_member", "=", 1);
  if (like) query = query.where(sql`lower(display_name)`, "like", likePattern(like));
  const rows = await query.orderBy("display_name").orderBy("id").limit(opts.limit ?? 50).execute();
  return rows.map((r) => ({ id: r.id, displayName: r.display_name, klassierung: r.klassierung, profileUrl: r.profile_url }));
}
