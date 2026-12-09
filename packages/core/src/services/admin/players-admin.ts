/**
 * Admin-CRUD für die Kader der aktuellen Saison. Eine Zeile ist eine Teamzuordnung
 * (core.team_assignment) einer Person (core.person); der Name gehört der Person und gilt in all
 * ihren Teams. Klassierung und mytennis-ID leben ausschliesslich im zentralen Register
 * (`player_registry`).
 */
import {
  comparePlayers,
  compareTeamsWithinGender,
  genderRank,
  myTennisUrlFromId,
  parseMyTennisId,
  playerNameKey,
  type AdminPlayer,
  type CaptainStatus,
} from "@tcw/shared";
import type { TcwDb } from "../../db/kysely.js";
import { currentSeason, repairPrimaries, rosterOf } from "../roster.js";
import { ConflictError, runDatabaseWrite, ValidationError } from "./errors.js";
import { enrichPlayer, syncPlayerToRegistry, linkPersonRegistryId } from "./enrich.js";
import { lockPersons } from "./persons-admin.js";

export interface PlayerInput {
  name: string;
  klassierung: string;
  mytennisId: string;
  team_id: number;
  captain_status: number;
  /** true makes this assignment the person's Hauptteam; false/absent leaves the Hauptteam as it is. */
  is_primary?: boolean;
}

function validatePlayer(input: Partial<PlayerInput>): PlayerInput {
  if (String(input.name ?? "").trim() === "") {
    throw new ValidationError("Feld 'name' ist erforderlich.");
  }
  const teamId = Number(input.team_id);
  if (!Number.isInteger(teamId) || teamId <= 0) {
    throw new ValidationError("team_id ist ungültig.");
  }
  const captainStatus = Number(input.captain_status);
  if (!Number.isInteger(captainStatus)) {
    throw new ValidationError("captain_status ist ungültig.");
  }
  if (![0, 1, 2].includes(captainStatus)) {
    throw new ValidationError("captain_status muss 0, 1 oder 2 sein.");
  }
  return {
    name: String(input.name).trim(),
    klassierung: String(input.klassierung ?? "").trim().toUpperCase(),
    // Numerische mytennis-ID (keine URL); myTennisUrlFromId verwirft Nicht-Numerisches.
    mytennisId: String(input.mytennisId ?? "").trim(),
    team_id: teamId,
    captain_status: captainStatus,
    is_primary: input.is_primary === true,
  };
}

interface PlayerRow {
  id: number;
  person_id: number;
  is_primary: boolean;
  name: string;
  klassierung: string | null;
  mytennisId: string | null;
  team_id: number;
  captain_status: number;
  team_gender: string;
  team_category: string;
  team_liga: string;
}

function toAdminPlayer(row: PlayerRow): AdminPlayer {
  return {
    id: row.id,
    personId: row.person_id,
    isPrimary: row.is_primary,
    name: row.name,
    klassierung: row.klassierung ?? "",
    mytennisId: row.mytennisId ?? "",
    teamId: row.team_id,
    captainStatus: row.captain_status as CaptainStatus,
    teamDisplay: `${row.team_gender} ${row.team_category} ${row.team_liga}`.replace(/\s+/g, " ").trim(),
  };
}

export async function listPlayers(database: TcwDb): Promise<AdminPlayer[]> {
  // The JS sort below is stable, so ties keep the old scan order (assignment id = old players.id).
  const rows: PlayerRow[] = await rosterOf(database, await currentSeason(database))
    .innerJoin("team as t", "t.id", "a.team_id")
    .leftJoin("player_registry as r", "r.id", "p.registry_id")
    .select([
      "a.id",
      "a.person_id",
      "a.is_primary",
      "p.name",
      "r.klassierung as klassierung",
      "r.mytennis_id as mytennisId",
      "a.team_id",
      "a.captain_status",
      "t.gender as team_gender",
      "t.category as team_category",
      "t.liga as team_liga",
    ])
    .orderBy("a.id")
    .execute();

  return rows.map(toAdminPlayer).sort((a, b) => {
    const teamA = parseTeam(a.teamDisplay);
    const teamB = parseTeam(b.teamDisplay);
    const byGender = genderRank(teamA.gender) - genderRank(teamB.gender);
    if (byGender !== 0) return byGender;
    const byTeam = compareTeamsWithinGender(teamA, teamB);
    if (byTeam !== 0) return byTeam;
    return comparePlayers(
      { captainStatus: a.captainStatus, klassierung: a.klassierung, name: a.name },
      { captainStatus: b.captainStatus, klassierung: b.klassierung, name: b.name },
    );
  });
}

function parseTeam(displayName: string): { gender: string; category: string; liga: string } {
  const [gender = "", category = "", ...rest] = displayName.split(" ");
  return { gender, category, liga: rest.join(" ") };
}

/** Registers the person as a member (also without URL) and links person.registry_id. Without an
 *  ID it enriches by name search. A registry entry held by another person is a conflict. */
async function syncRosterIdentity(
  database: TcwDb,
  personId: number,
  input: { name: string; klassierung: string; mytennisId: string },
  myTennisTimeoutMs: number,
): Promise<void> {
  const url = myTennisUrlFromId(input.mytennisId);
  const regId = await syncPlayerToRegistry(database, {
    name: input.name,
    klassierung: input.klassierung.trim() === "" ? null : input.klassierung,
    myTennisID: url,
  });
  await linkPersonRegistryId(database, personId, regId);
  // Keine ID gepflegt → per Namenssuche URL + Klassierung ergänzen (schreibt ins Register).
  if (!url) await enrichPlayer(database, personId, myTennisTimeoutMs);
}

/**
 * The person that already holds the registry entry these inputs resolve to, the same way
 * upsertPlayer resolves it: by mytennis-ID, else by a name-only entry with the name key.
 */
async function holderOfRegistryTarget(db: TcwDb, url: string | null, name: string): Promise<number | undefined> {
  const mytennisId = parseMyTennisId(url);
  const byId = mytennisId
    ? await db.selectFrom("player_registry").select("id").where("mytennis_id", "=", mytennisId).executeTakeFirst()
    : undefined;
  // An ID the registry does not know yet lands on the name-only entry, as in upsertPlayer.
  const target = byId ?? await db.selectFrom("player_registry").select("id")
    .where("mytennis_id", "is", null).where("name_key", "=", playerNameKey(name)).orderBy("id").limit(1).executeTakeFirst();
  if (!target) return undefined;
  const row = await db.selectFrom("person").select("id").where("registry_id", "=", target.id).executeTakeFirst();
  return row?.id;
}

/**
 * Without a mytennis-ID: the one person with this name, by its own name or by its registry entry
 * (an import can rewrite the registry name, e.g. with a middle name).
 */
async function personByName(db: TcwDb, name: string): Promise<number | undefined> {
  const key = playerNameKey(name);
  const rows = await db.selectFrom("person as p")
    .leftJoin("player_registry as r", "r.id", "p.registry_id")
    .select(["p.id", "p.name", "r.name_key"])
    .execute();
  const ids = new Set(rows.filter((r) => r.name_key === key || playerNameKey(r.name) === key).map((r) => r.id));
  if (ids.size > 1) throw new ConflictError(`Es gibt mehrere Personen namens ${name}: bitte die mytennis-ID angeben.`);
  return [...ids][0];
}

/** Serialises all assignment writes of one person (Hauptteam invariants). */
async function lockPerson(trx: TcwDb, personId: number): Promise<void> {
  await trx.selectFrom("person").select("id").where("id", "=", personId).forUpdate().execute();
}

/** Makes `assignmentId` the Hauptteam of its person in its season. */
async function makePrimary(trx: TcwDb, assignmentId: number, personId: number, season: number): Promise<void> {
  await trx.updateTable("team_assignment").set({ is_primary: false })
    .where("person_id", "=", personId).where("season", "=", season).where("id", "<>", assignmentId).execute();
  await trx.updateTable("team_assignment").set({ is_primary: true }).where("id", "=", assignmentId).execute();
}

/** The one person with this name that has no registry link yet (e.g. a member from the Fairgate import). */
async function unlinkedPersonByName(trx: TcwDb, name: string): Promise<{ id: number; registry_id: number | null } | undefined> {
  const key = playerNameKey(name);
  const rows = await trx.selectFrom("person").select(["id", "name", "registry_id"]).where("registry_id", "is", null).execute();
  const same = rows.filter((r) => playerNameKey(r.name) === key);
  if (same.length > 1) throw new ConflictError(`Es gibt mehrere Personen namens ${name}: bitte zuerst unter „Personen“ zusammenführen.`);
  return same[0];
}

/**
 * New assignment in the current season. A person already known by the same registry entry
 * (same MyTennis profile or name), or a member without registry link and with the same name,
 * gets the team instead of a second person; an unlinked one is linked to the registry first.
 */
export async function createPlayer(
  database: TcwDb,
  input: Partial<PlayerInput>,
  myTennisTimeoutMs: number,
): Promise<void> {
  const player = validatePlayer(input);
  const url = myTennisUrlFromId(player.mytennisId);
  // Without an ID the name decides: a known person keeps its registry entry (and its mytennis-ID).
  const byName = url ? undefined : await personByName(database, player.name);
  const regId = byName === undefined
    ? await syncPlayerToRegistry(database, {
      name: player.name,
      klassierung: player.klassierung.trim() === "" ? null : player.klassierung,
      myTennisID: url,
    })
    : 0;
  const { personId, isNew, unlinked } = await database.transaction().execute(async (trx) => {
    // Same lock as the persons import: a member it creates meanwhile is found here, not doubled.
    await lockPersons(trx);
    const season = await currentSeason(trx);
    let known = byName === undefined ? undefined : await trx.selectFrom("person").select(["id", "registry_id"]).where("id", "=", byName).executeTakeFirst();
    if (!known && regId > 0) known = await trx.selectFrom("person").select(["id", "registry_id"]).where("registry_id", "=", regId).executeTakeFirst();
    if (!known) known = await unlinkedPersonByName(trx, player.name);
    if (known?.registry_id === null && regId > 0) {
      const id = known.id;
      await runDatabaseWrite(() => trx.updateTable("person").set({ registry_id: regId }).where("id", "=", id).execute());
      known = { id, registry_id: regId };
    }
    // A helper guest (C3) who joins a team is a club member from now on, as in mergePersons.
    if (known) await trx.updateTable("person").set({ kind: "member" }).where("id", "=", known.id).where("kind", "=", "guest").execute();
    const person = known ?? await runDatabaseWrite(() =>
      trx.insertInto("person").values({ name: player.name, registry_id: regId > 0 ? regId : null }).returning("id").executeTakeFirstOrThrow(),
    );
    await lockPerson(trx, person.id);
    const inTeam = await trx.selectFrom("team_assignment").select("id")
      .where("person_id", "=", person.id).where("team_id", "=", player.team_id).where("season", "=", season).executeTakeFirst();
    if (inTeam) throw new ConflictError(`${player.name} ist in diesem Team schon eingetragen.`);
    const hasPrimary = await trx.selectFrom("team_assignment").select("id")
      .where("person_id", "=", person.id).where("season", "=", season).where("is_primary", "=", true).executeTakeFirst();
    const { id } = await runDatabaseWrite(() =>
      trx.insertInto("team_assignment")
        .values({ person_id: person.id, team_id: player.team_id, season, captain_status: player.captain_status, is_primary: !hasPrimary })
        .returning("id")
        .executeTakeFirstOrThrow(),
    );
    if (player.is_primary) await makePrimary(trx, id, person.id, season);
    return { personId: person.id, isNew: !known, unlinked: known?.registry_id === null };
  });
  // A known member without registry link gets it like an edited player (registry, Klassierung, profile).
  if (unlinked) await syncRosterIdentity(database, personId, player, myTennisTimeoutMs);
  // A known player keeps the profile it has; only a new one is looked up by name.
  else if (!url && isNew) await enrichPlayer(database, personId, myTennisTimeoutMs);
}

/** Changes one assignment (team, captain, Hauptteam) and the name of its person. */
export async function updatePlayer(
  database: TcwDb,
  id: number,
  input: Partial<PlayerInput>,
  myTennisTimeoutMs: number,
): Promise<void> {
  const player = validatePlayer(input);
  const assignment = await database.selectFrom("team_assignment").select("person_id").where("id", "=", id).executeTakeFirst();
  if (!assignment) throw new ValidationError("Diese Teamzuordnung gibt es nicht mehr. Seite neu laden.");
  // Refuse before writing anything: the registry entry these inputs point to belongs to someone else.
  const holder = await holderOfRegistryTarget(database, myTennisUrlFromId(player.mytennisId), player.name);
  if (holder !== undefined && holder !== assignment.person_id) {
    throw new ConflictError("Dieses MyTennis-Profil gehört schon zu einer anderen Person.");
  }
  const personId = await database.transaction().execute(async (trx) => {
    await lockPerson(trx, assignment.person_id);
    const current = await trx.selectFrom("team_assignment").select(["person_id", "season"]).where("id", "=", id).executeTakeFirst();
    if (!current) throw new ValidationError("Diese Teamzuordnung gibt es nicht mehr. Seite neu laden.");
    await runDatabaseWrite(async () => {
      await trx.updateTable("person").set({ name: player.name }).where("id", "=", current.person_id).execute();
      await trx.updateTable("team_assignment")
        .set({ team_id: player.team_id, captain_status: player.captain_status })
        .where("id", "=", id)
        .execute();
    });
    if (player.is_primary) await makePrimary(trx, id, current.person_id, current.season);
    return current.person_id;
  });
  await syncRosterIdentity(database, personId, player, myTennisTimeoutMs);
}

/** Removes one assignment; the person stays (other teams, other seasons, later the member list). */
export async function deletePlayer(database: TcwDb, id: number): Promise<void> {
  await database.transaction().execute(async (trx) => {
    const current = await trx.selectFrom("team_assignment").select("person_id").where("id", "=", id).executeTakeFirst();
    if (!current) return;
    await lockPerson(trx, current.person_id);
    await trx.deleteFrom("team_assignment").where("id", "=", id).execute();
    await repairPrimaries(trx);
  });
}
