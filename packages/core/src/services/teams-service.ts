/**
 * Aufbau der öffentlichen Team- und Spielerliste aus der Datenbank.
 */
import {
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

interface TeamRow {
  id: number;
  gender: string;
  category: string;
  liga: string;
  teamziel: string;
  trainingstag: string;
}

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
  const teamRows: TeamRow[] = await database
    .selectFrom("team")
    .select(["id", "gender", "category", "liga", "teamziel", "trainingstag"])
    .orderBy("id")
    .execute();
  // Kader der aktuellen Saison; Klassierung + Profil-URL kommen aus dem zentralen Register.
  // The public player id is the person id (Helferpunkte stores it as spieler_id).
  const playerRows: PlayerRow[] = await rosterOf(database, await currentSeason(database))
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
      title: buildTeamTitle(row.gender, row.category, row.liga),
      gender: row.gender as Gender,
      category: row.category,
      liga: row.liga,
      teamziel: row.teamziel,
      trainingstag: row.trainingstag,
      players,
    };
  });

  const damen = teams.filter((team) => team.gender === "Damen").sort(compareTeamsWithinGender);
  const herren = teams.filter((team) => team.gender === "Herren").sort(compareTeamsWithinGender);
  return { damen, herren };
}
