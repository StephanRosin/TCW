import assert from "node:assert/strict";
import { test } from "node:test";
import { openTestDb } from "../../db/test-db.js";
import { listTeams } from "./teams-admin.js";

test("listTeams: liefert den Captain je Team, Stellvertreter zählt nicht", async () => {
  const { db, close } = await openTestDb();
  try {
    const team = { gender: "Herren", category: "Aktiv", liga: "1. Liga" };
    const { id: withCaptain } = await db.insertInto("teams").values(team).returning("id").executeTakeFirstOrThrow();
    const { id: withoutCaptain } = await db.insertInto("teams").values(team).returning("id").executeTakeFirstOrThrow();
    await db.insertInto("players").values([
      { name: "Anna Captain", team_id: withCaptain, captain_status: 1 },
      { name: "Vize Spieler", team_id: withoutCaptain, captain_status: 2 },
    ]).execute();

    const byId = new Map((await listTeams(db)).map((t) => [t.id, t.captain]));
    assert.equal(byId.get(withCaptain), "Anna Captain");
    assert.equal(byId.get(withoutCaptain), null);
  } finally {
    await close();
  }
});
