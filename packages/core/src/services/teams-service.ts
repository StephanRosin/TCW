/**
 * Aufbau der öffentlichen Team- und Spielerliste aus der Datenbank.
 */
import {
  CAPTAIN_STATUS,
  cleanPlayerName,
  comparePlayers,
  compareTeamsWithinGender,
  safeExternalUrl,
  type CaptainStatus,
  type Gender,
  type PublicPlayer,
  type PublicTeam,
  type PublicTeamsResponse,
} from "@tcw/shared";
import type { TcwDb } from "../db/kysely.js";
import { currentSeason, rosterOf } from "./roster.js";

interface PlayerRow {
  id: number;
  name: string;
  klassierung: string | null;
  profile_url: string | null;
  team_id: number;
  captain_status: number;
  is_primary: boolean;
}

export function buildTeamTitle(gender: string, category: string, liga: string): string {
  return `${gender} ${category} ${liga}`.replace(/\s+/g, " ").trim();
}

function captainInitials(name: string): string {
  const parts = cleanPlayerName(name).split(/\s+/);
  return parts.length < 2 ? "" : (parts[0]!.charAt(0) + parts.at(-1)!.charAt(0)).toUpperCase();
}

// Alle Teams vor dem Filtern vergleichen. Namensgleiche Teams trainieren oft an verschiedenen Tagen.
export async function seasonTeams(database: TcwDb, season: number) {
  const rows = await database
    .selectFrom("team as t")
    .select((eb) => [
      "t.id", "t.gender", "t.category", "t.liga", "t.teamziel", "t.trainingstag",
      eb.selectFrom("team_assignment as a")
        .innerJoin("person as p", "p.id", "a.person_id")
        .select("p.name")
        .whereRef("a.team_id", "=", "t.id")
        .where("a.season", "=", season)
        .where("a.captain_status", "=", CAPTAIN_STATUS.captain)
        .orderBy("a.id")
        .limit(1)
        .as("captain"),
    ])
    .orderBy("t.id")
    .execute();

  const counts = new Map<string, number>();
  const teams = rows.map((row) => {
    const title = buildTeamTitle(row.gender, row.category, row.liga);
    counts.set(title, (counts.get(title) ?? 0) + 1);
    return { ...row, gender: row.gender as Gender, title };
  });
  for (const team of teams) {
    if (!team.captain || counts.get(team.title) === 1) continue;
    const initials = captainInitials(team.captain);
    if (initials) team.title += ` (${initials})`;
  }
  return teams;
}

function toPublicPlayer(row: PlayerRow): PublicPlayer {
  return {
    id: row.id,
    name: row.name,
    klassierung: row.klassierung ?? "",
    myTennisUrl: safeExternalUrl(row.profile_url),
    captainStatus: row.captain_status as CaptainStatus,
    // Only on a person's other teams: a consumer that needs one team per person (Helferpunkte) skips these.
    ...(row.is_primary ? {} : { secondary: true as const }),
  };
}

export async function getPublicTeams(database: TcwDb): Promise<PublicTeamsResponse> {
  const season = await currentSeason(database);
  const teamRows = await seasonTeams(database, season);
  // Kader der aktuellen Saison; Klassierung + Profil-URL kommen aus dem zentralen Register.
  // The public player id is the person id (Helferpunkte stores it as spieler_id).
  const playerRows: PlayerRow[] = await rosterOf(database, season)
    .leftJoin("player_registry as r", "r.id", "p.registry_id")
    .select(["p.id", "p.name", "r.klassierung", "r.profile_url", "a.team_id", "a.captain_status", "a.is_primary"])
    .orderBy("p.id")
    .orderBy("a.id")
    .execute();

  const playersByTeam = new Map<number, PublicPlayer[]>();
  for (const row of playerRows) {
    const list = playersByTeam.get(row.team_id) ?? [];
    list.push(toPublicPlayer(row));
    playersByTeam.set(row.team_id, list);
  }

  const teams: PublicTeam[] = teamRows.map((row) => {
    const players = (playersByTeam.get(row.id) ?? []).sort(comparePlayers);
    return {
      id: row.id,
      title: row.title,
      gender: row.gender,
      category: row.category,
      liga: row.liga,
      teamziel: row.teamziel,
      trainingstag: row.trainingstag,
      players,
    };
  });

  const damen = teams.filter((team) => team.gender === "Damen").sort(compareTeamsWithinGender);
  const herren = teams.filter((team) => team.gender === "Herren").sort(compareTeamsWithinGender);
  return { season, damen, herren };
}
