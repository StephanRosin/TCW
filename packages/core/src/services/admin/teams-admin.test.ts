import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "../../db/connection.js";
import { listTeams } from "./teams-admin.js";

test("listTeams: liefert den Captain je Team, Stellvertreter zählt nicht", () => {
  const db = openDatabase({ filePath: ":memory:" });
  const insertTeam = db.prepare("INSERT INTO teams (gender, category, liga) VALUES ('Herren', 'Aktiv', '1. Liga')");
  const withCaptain = Number(insertTeam.run().lastInsertRowid);
  const withoutCaptain = Number(insertTeam.run().lastInsertRowid);
  const insertPlayer = db.prepare("INSERT INTO players (name, team_id, captain_status) VALUES (?, ?, ?)");
  insertPlayer.run("Anna Captain", withCaptain, 1);
  insertPlayer.run("Vize Spieler", withoutCaptain, 2);

  const byId = new Map(listTeams(db).map((team) => [team.id, team.captain]));
  assert.equal(byId.get(withCaptain), "Anna Captain");
  assert.equal(byId.get(withoutCaptain), null);
});
