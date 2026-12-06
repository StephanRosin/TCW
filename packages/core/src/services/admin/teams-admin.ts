/**
 * Admin-CRUD für Teams. Der Anzeigename ergibt sich aus Geschlecht, Kategorie
 * und Liga und ist nicht editierbar.
 */
import { CAPTAIN_STATUS, compareTeamsWithinGender, genderRank, type AdminTeam, type Gender } from "@tcw/shared";
import type { TcwDb } from "../../db/kysely.js";
import { currentSeason, repairPrimaries } from "../roster.js";
import { runDatabaseWrite, ValidationError } from "./errors.js";

export interface TeamInput {
  gender: string;
  category: string;
  liga: string;
  teamziel: string;
  trainingstag: string;
}

const REQUIRED_FIELDS: ReadonlyArray<keyof TeamInput> = [
  "gender",
  "category",
  "liga",
  "teamziel",
  "trainingstag",
];

function validateTeam(input: Partial<TeamInput>): TeamInput {
  for (const field of REQUIRED_FIELDS) {
    if (String(input[field] ?? "").trim() === "") {
      throw new ValidationError(`Feld '${field}' ist erforderlich.`);
    }
  }
  if (input.gender !== "Damen" && input.gender !== "Herren") {
    throw new ValidationError("gender muss 'Damen' oder 'Herren' sein.");
  }
  return {
    gender: input.gender,
    category: String(input.category).trim(),
    liga: String(input.liga).trim(),
    teamziel: String(input.teamziel).trim(),
    trainingstag: String(input.trainingstag).trim(),
  };
}

interface TeamRow {
  id: number;
  gender: string;
  category: string;
  liga: string;
  teamziel: string;
  trainingstag: string;
  captain: string | null;
}

function toAdminTeam(row: TeamRow): AdminTeam {
  return {
    id: row.id,
    displayName: `${row.gender} ${row.category} ${row.liga}`.replace(/\s+/g, " ").trim(),
    captain: row.captain,
    gender: row.gender as Gender,
    category: row.category,
    liga: row.liga,
    teamziel: row.teamziel,
    trainingstag: row.trainingstag,
  };
}

export async function listTeams(database: TcwDb): Promise<AdminTeam[]> {
  const season = await currentSeason(database);
  const rows: TeamRow[] = await database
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
  return rows
    .map(toAdminTeam)
    .sort((a, b) => genderRank(a.gender) - genderRank(b.gender) || compareTeamsWithinGender(a, b));
}

export async function createTeam(database: TcwDb, input: Partial<TeamInput>): Promise<void> {
  const team = validateTeam(input);
  await runDatabaseWrite(() => database.insertInto("team").values(team).execute());
}

export async function updateTeam(database: TcwDb, id: number, input: Partial<TeamInput>): Promise<void> {
  const team = validateTeam(input);
  await runDatabaseWrite(() => database.updateTable("team").set(team).where("id", "=", id).execute());
}

/** Deletes the team with its assignments (all seasons); people who lose their Hauptteam get another. */
export async function deleteTeam(database: TcwDb, id: number): Promise<void> {
  await database.transaction().execute(async (trx) => {
    // Same lock as the player writes: no concurrent add may see this team's assignments as Hauptteam.
    await trx.selectFrom("person").select("id")
      .where("id", "in", (eb) => eb.selectFrom("team_assignment").select("person_id").where("team_id", "=", id))
      .orderBy("id").forUpdate().execute();
    await trx.deleteFrom("team").where("id", "=", id).execute();
    await repairPrimaries(trx);
  });
}
