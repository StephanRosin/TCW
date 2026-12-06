import assert from "node:assert/strict";
import { test } from "node:test";
import { openTestDb } from "../../db/test-db.js";
import { createPlayer, listPlayers } from "./players-admin.js";
import { listMembers } from "../player-registry.js";

// Roster-Schreibpfad mit numerischer mytennis-ID: die URL ist aus der ID baubar,
// daher netzfrei. Der Spieler landet als Mitglied im Register (mit Profil-URL),
// players.registry_id ist gesetzt und listPlayers liefert die numerische ID zurück.
test("createPlayer: numerische mytennisId spiegelt netzfrei ins Register (Mitglied + URL + FK)", async () => {
  const { db, close } = await openTestDb();
  try {
    const { id: teamId } = await db
      .insertInto("teams")
      .values({ gender: "Herren", category: "1", liga: "3. Liga" })
      .returning("id")
      .executeTakeFirstOrThrow();

    await createPlayer(
      db,
      {
        name: "Test Spieler",
        klassierung: "R4",
        mytennisId: "654321",
        team_id: teamId,
        captain_status: 0,
      },
      1000,
    );

    // players-Zeile existiert mit gesetztem registry_id (harter FK aufs Register).
    const row = await db
      .selectFrom("players as p")
      .innerJoin("player_registry as r", "r.id", "p.registry_id")
      .select(["p.registry_id", "r.profile_url", "r.is_tcw_member", "r.member_source"])
      .executeTakeFirst();
    assert.ok(row && row.registry_id! > 0, "registry_id gesetzt");
    assert.equal(row.profile_url, "https://www.mytennis.ch/de/spieler/654321");
    assert.equal(row.is_tcw_member, 1, "Register-Eintrag ist Mitglied");
    assert.equal(row.member_source, "roster");

    // Register hat genau diesen einen Spieler als Mitglied.
    const members = await listMembers(db);
    assert.equal(members.length, 1);
    assert.equal(members[0]!.profileUrl, "https://www.mytennis.ch/de/spieler/654321");

    // listPlayers liest Klassierung + numerische ID übers Register.
    const players = await listPlayers(db);
    assert.equal(players.length, 1);
    assert.equal(players[0]!.mytennisId, "654321");
    assert.equal(players[0]!.klassierung, "R4");
  } finally {
    await close();
  }
});

// Invariante: auch ohne mytennisId ist der Spieler danach Mitglied mit gesetztem
// registry_id (name-only). Der einwortige Name lässt enrichPlayer vor jedem
// Netzwerkzugriff aussteigen → der Test bleibt netzfrei.
test("createPlayer: ohne mytennisId trotzdem Mitglied mit registry_id (Invariante, netzfrei)", async () => {
  const { db, close } = await openTestDb();
  try {
    const { id: teamId } = await db
      .insertInto("teams")
      .values({ gender: "Herren", category: "1", liga: "3. Liga" })
      .returning("id")
      .executeTakeFirstOrThrow();

    await createPlayer(
      db,
      { name: "Einzelname", klassierung: "", mytennisId: "", team_id: teamId, captain_status: 0 },
      1000,
    );

    const row = await db
      .selectFrom("players as p")
      .innerJoin("player_registry as r", "r.id", "p.registry_id")
      .select(["p.registry_id", "r.is_tcw_member", "r.member_source"])
      .executeTakeFirst();
    assert.ok(row && row.registry_id! > 0, "registry_id gesetzt");
    assert.equal(row.is_tcw_member, 1, "name-only Register-Eintrag ist Mitglied");
    assert.equal(row.member_source, "roster");
  } finally {
    await close();
  }
});
