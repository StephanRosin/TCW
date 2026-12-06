import assert from "node:assert/strict";
import { test } from "node:test";
import { addRosterPlayer, openTestDb } from "../db/test-db.js";
import { listPlayers } from "./admin/players-admin.js";
import { listTeams } from "./admin/teams-admin.js";
import { backfillPlayerRegistry } from "./player-registry-backfill.js";
import { suggestPlayers } from "./player-matches-service.js";
import { upsertPlayer } from "./player-registry.js";
import { getRankingChanges } from "./ranking-service.js";

const URL = "https://www.mytennis.ch/de/spieler/424242";

// Every former players reader: a person only in another season is invisible, and without a
// current season each of them refuses instead of answering with an empty roster.
test("Kader-Leser sehen nur die aktuelle Saison und verweigern ohne Saison", async () => {
  const { db, close } = await openTestDb();
  try {
    const { id: teamId } = await db.insertInto("team").values({ gender: "Herren", category: "Aktiv", liga: "NLC" }).returning("id").executeTakeFirstOrThrow();
    await db.insertInto("season").values({ year: 2028 }).execute();
    const regId = await upsertPlayer(db, { name: "Zora Zukunft", url: URL });
    await db.updateTable("player_registry").set({ is_tcw_member: 1 }).where("id", "=", regId).execute();
    await addRosterPlayer(db, { name: "Zora Zukunft", team_id: teamId, registry_id: regId, captain_status: 1, season: 2028 });
    await db.insertInto("ranking_changes")
      .values({ player_id: regId, player_name: "Importiert Anders (R5)", myTennisID: URL, old_klassierung: "R5", new_klassierung: "R4", changed_at: "2026-10-07 06:30:00" })
      .execute();
    // A non-member registry entry whose person is only in 2028: the backfill must not make it a member.
    const otherReg = await upsertPlayer(db, { name: "Otto Später" });
    await addRosterPlayer(db, { name: "Otto Später", team_id: teamId, registry_id: otherReg, season: 2028 });

    assert.deepEqual(await listPlayers(db), []);
    assert.equal((await listTeams(db))[0]!.captain, null);
    assert.deepEqual(await suggestPlayers(db, "Zukunft"), []);
    const ranking = (await getRankingChanges(db)).items;
    assert.equal(ranking.length, 1);
    assert.notEqual(ranking[0]!.playerName, "Zora Zukunft", "kein Kadername aus einer anderen Saison");
    await backfillPlayerRegistry(db);
    const other = await db.selectFrom("player_registry").select("is_tcw_member").where("id", "=", otherReg).executeTakeFirstOrThrow();
    assert.equal(other.is_tcw_member, 0);

    await db.updateTable("season").set({ is_current: false }).execute();
    for (const read of [listPlayers, listTeams, (d: typeof db) => suggestPlayers(d, "Zukunft"), getRankingChanges]) {
      await assert.rejects(read(db), /Keine aktuelle Saison/);
    }
  } finally {
    await close();
  }
});
