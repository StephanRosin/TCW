import assert from "node:assert/strict";
import { test } from "node:test";
import { openTestDb } from "../db/test-db.js";
import { upsertPlayer } from "./player-registry.js";
import { getPublicTeams } from "./teams-service.js";

test("getPublicTeams liest Klassierung + mytennis-URL aus dem Register, nicht aus den players-Spalten", async () => {
  const { db, close } = await openTestDb();
  try {
    const { id: teamId } = await db
      .insertInto("teams")
      .values({ gender: "Herren", category: "30", liga: "3. Liga", teamziel: "", trainingstag: "" })
      .returning("id")
      .executeTakeFirstOrThrow();

    // Register-Eintrag mit den "wahren" Werten (Register-Klassierung + Profil-URL).
    const registryUrl = "https://www.mytennis.ch/de/spieler/177712";
    const registryId = await upsertPlayer(db, {
      name: "Markus Rauch",
      url: registryUrl,
      klassierung: "R7",
    });

    // Spieler nur noch über registry_id ans Register gebunden: Klassierung/URL kommen
    // ausschließlich aus dem Register (die früheren players-Spalten wurden gedroppt).
    await db
      .insertInto("players")
      .values({ name: "Markus Rauch", team_id: teamId, captain_status: 0, registry_id: registryId })
      .execute();

    const result = await getPublicTeams(db);
    const team = [...result.damen, ...result.herren].find((t) => t.id === teamId);
    assert.ok(team, "Team muss in der öffentlichen Antwort enthalten sein");
    const player = team!.players.find((p) => p.name === "Markus Rauch");
    assert.ok(player, "Spieler muss im Team enthalten sein");

    assert.equal(player!.klassierung, "R7", "Klassierung muss aus dem Register kommen, nicht aus players.klassierung");
    assert.equal(player!.myTennisUrl, registryUrl, "myTennisUrl muss aus dem Register kommen, nicht aus players.myTennisID");
  } finally {
    await close();
  }
});

test("getPublicTeams: NULL registry_id liefert leere Klassierung/URL statt den Spieler zu verlieren", async () => {
  const { db, close } = await openTestDb();
  try {
    const { id: teamId } = await db
      .insertInto("teams")
      .values({ gender: "Damen", category: "40", liga: "2. Liga", teamziel: "", trainingstag: "" })
      .returning("id")
      .executeTakeFirstOrThrow();

    await db
      .insertInto("players")
      .values({ name: "Ohne Register", team_id: teamId, captain_status: 0, registry_id: null })
      .execute();

    const result = await getPublicTeams(db);
    const team = [...result.damen, ...result.herren].find((t) => t.id === teamId);
    assert.ok(team);
    const player = team!.players.find((p) => p.name === "Ohne Register");
    assert.ok(player, "Spieler ohne registry_id darf nicht aus der Antwort fallen (LEFT JOIN)");
    assert.equal(player!.klassierung, "");
    assert.equal(player!.myTennisUrl, "");
  } finally {
    await close();
  }
});
