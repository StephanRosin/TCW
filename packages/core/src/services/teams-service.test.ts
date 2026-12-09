import assert from "node:assert/strict";
import { test } from "node:test";
import { addRosterPlayer, openTestDb } from "../db/test-db.js";
import { upsertPlayer } from "./player-registry.js";
import { getPublicTeams } from "./teams-service.js";

test("getPublicTeams liest Klassierung + mytennis-URL aus dem Register, nicht aus den players-Spalten", async () => {
  const { db, close } = await openTestDb();
  try {
    const { id: teamId } = await db
      .insertInto("team")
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
    // ausschliesslich aus dem Register (die früheren players-Spalten wurden gedroppt).
    await addRosterPlayer(db, { name: "Markus Rauch", team_id: teamId, registry_id: registryId });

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
      .insertInto("team")
      .values({ gender: "Damen", category: "40", liga: "2. Liga", teamziel: "", trainingstag: "" })
      .returning("id")
      .executeTakeFirstOrThrow();

    await addRosterPlayer(db, { name: "Ohne Register", team_id: teamId });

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

test("getPublicTeams zeigt nur die aktuelle Saison, markiert Zweitteams und verweigert ohne Saison", async () => {
  const { db, close } = await openTestDb();
  try {
    const team = { gender: "Herren", category: "Aktiv", liga: "NLC", teamziel: "", trainingstag: "" };
    const { id: first } = await db.insertInto("team").values(team).returning("id").executeTakeFirstOrThrow();
    const { id: second } = await db.insertInto("team").values({ ...team, liga: "1. Liga" }).returning("id").executeTakeFirstOrThrow();
    const { personId } = await addRosterPlayer(db, { name: "Beat Weg", team_id: first });
    await db.insertInto("team_assignment").values({ person_id: personId, team_id: second, season: 2027, is_primary: false }).execute();
    await db.insertInto("season").values({ year: 2028 }).execute();
    await addRosterPlayer(db, { name: "Nur Nächstes Jahr", team_id: first, season: 2028 });

    const teams = (await getPublicTeams(db)).herren;
    const players = (id: number) => teams.find((t) => t.id === id)!.players;
    // Public id = person id in both teams; only the second team carries the flag.
    assert.deepEqual(players(first), [{ id: personId, name: "Beat Weg", klassierung: "", myTennisUrl: "", captainStatus: 0 }]);
    assert.deepEqual(players(second).map((p) => [p.id, p.secondary]), [[personId, true]]);

    await db.updateTable("season").set({ is_current: false }).execute();
    await assert.rejects(getPublicTeams(db), /Keine aktuelle Saison/);
  } finally {
    await close();
  }
});
