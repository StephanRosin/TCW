/**
 * The club roster since B5: team assignments of a season with their person. Before, one row of
 * spielbetrieb.players was both. Every reader of "the players" goes through here, so a person
 * removed from all teams no longer shows up anywhere.
 */
import type { TcwDb } from "../db/kysely.js";

/**
 * Year of the current season. Without one there is no roster: an error, never empty teams
 * (the Helferpunkte sync would read empty teams as "everyone lost their team").
 */
export async function currentSeason(db: TcwDb): Promise<number> {
  const row = await db.selectFrom("season").select("year").where("is_current", "=", true).executeTakeFirst();
  if (!row) throw new Error("Keine aktuelle Saison in core.season: ohne sie gibt es keine Kader.");
  return row.year;
}

/** Assignments of one season joined with their person, as `a` and `p`. */
export function rosterOf(db: TcwDb, season: number) {
  return db.selectFrom("team_assignment as a").innerJoin("person as p", "p.id", "a.person_id").where("a.season", "=", season);
}

/**
 * Every person keeps exactly one Hauptteam per season in which they have assignments: after a
 * deletion removed it, the oldest remaining assignment takes over.
 */
export async function repairPrimaries(db: TcwDb): Promise<void> {
  await db
    .updateTable("team_assignment")
    .set({ is_primary: true })
    .where("id", "in", (eb) =>
      eb.selectFrom("team_assignment")
        .select((e) => e.fn.min<number>("id").as("id"))
        .groupBy(["person_id", "season"])
        .having((e) => e.fn<boolean>("bool_or", ["is_primary"]), "=", false),
    )
    .execute();
}
