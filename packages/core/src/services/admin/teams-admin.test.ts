import assert from "node:assert/strict";
import { test } from "node:test";
import { addRosterPlayer, openTestDb } from "../../db/test-db.js";
import { listTeams } from "./teams-admin.js";

test("listTeams: liefert den Captain je Team, Stellvertreter zählt nicht", async () => {
  const { db, close } = await openTestDb();
  try {
    const team = { gender: "Herren", category: "Aktiv", liga: "1. Liga" };
    const { id: withCaptain } = await db.insertInto("team").values(team).returning("id").executeTakeFirstOrThrow();
    const { id: withoutCaptain } = await db.insertInto("team").values(team).returning("id").executeTakeFirstOrThrow();
    await addRosterPlayer(db, { name: "Anna Captain", team_id: withCaptain, captain_status: 1 });
    await addRosterPlayer(db, { name: "Vize Spieler", team_id: withoutCaptain, captain_status: 2 });

    const byId = new Map((await listTeams(db)).map((t) => [t.id, t.captain]));
    assert.equal(byId.get(withCaptain), "Anna Captain");
    assert.equal(byId.get(withoutCaptain), null);
  } finally {
    await close();
  }
});
