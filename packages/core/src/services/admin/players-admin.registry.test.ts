import assert from "node:assert/strict";
import { test } from "node:test";
import { openTestDb } from "../../db/test-db.js";
import { getPublicTeams } from "../teams-service.js";
import { deleteTeam } from "./teams-admin.js";
import { createPlayer, deletePlayer, listPlayers, updatePlayer } from "./players-admin.js";
import { listMembers } from "../player-registry.js";

// Roster-Schreibpfad mit numerischer mytennis-ID: die URL ist aus der ID baubar,
// daher netzfrei. Der Spieler landet als Mitglied im Register (mit Profil-URL),
// person.registry_id ist gesetzt und listPlayers liefert die numerische ID zurück.
test("createPlayer: numerische mytennisId spiegelt netzfrei ins Register (Mitglied + URL + FK)", async () => {
  const { db, close } = await openTestDb();
  try {
    const { id: teamId } = await db
      .insertInto("team")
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

    // Person existiert mit gesetztem registry_id (harter FK aufs Register).
    const row = await db
      .selectFrom("person as p")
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
      .insertInto("team")
      .values({ gender: "Herren", category: "1", liga: "3. Liga" })
      .returning("id")
      .executeTakeFirstOrThrow();

    await createPlayer(
      db,
      { name: "Einzelname", klassierung: "", mytennisId: "", team_id: teamId, captain_status: 0 },
      1000,
    );

    const row = await db
      .selectFrom("person as p")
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

// Person und Teamzuordnung haben hier bewusst verschiedene ids: die öffentliche id ist die Person,
// die Admin-id die Zuordnung. Ein Fehler, der beide verwechselt, fällt nur so auf.
test("Zweites Team: gleiche Person, eigenes Hauptteam, Konflikt im selben Team, Löschen vergibt das Hauptteam neu", async () => {
  const { db, close } = await openTestDb();
  try {
    const team = { gender: "Herren", category: "Aktiv", liga: "NLC" };
    const { id: a } = await db.insertInto("team").values(team).returning("id").executeTakeFirstOrThrow();
    const { id: b } = await db.insertInto("team").values({ ...team, liga: "1. Liga" }).returning("id").executeTakeFirstOrThrow();
    await db.insertInto("person").values({ name: "Platzhalter" }).execute();
    const input = { name: "Beat Weg", klassierung: "R3", mytennisId: "777", captain_status: 0 };

    await createPlayer(db, { ...input, team_id: a }, 1000);
    await createPlayer(db, { ...input, team_id: b }, 1000);
    await assert.rejects(createPlayer(db, { ...input, team_id: b }, 1000), /schon eingetragen/);

    const rows = await listPlayers(db);
    assert.equal(rows.length, 2);
    const [inA, inB] = [rows.find((r) => r.teamId === a)!, rows.find((r) => r.teamId === b)!];
    assert.equal(inA.personId, inB.personId);
    assert.notEqual(inA.id, inA.personId);
    assert.deepEqual([inA.isPrimary, inB.isPrimary], [true, false]);
    const persons = await db.selectFrom("person").select("id").execute();
    assert.equal(persons.length, 2, "Platzhalter + Beat, keine zweite Beat-Person");

    // Hauptteam wechseln; der Name gilt für die Person in beiden Teams.
    await updatePlayer(db, inB.id, { ...input, name: "Beat Weg-Muster", team_id: b, is_primary: true }, 1000);
    const after = await listPlayers(db);
    assert.deepEqual(after.map((r) => [r.teamId, r.isPrimary, r.name]).sort(), [[a, false, "Beat Weg-Muster"], [b, true, "Beat Weg-Muster"]]);
    const pub = await getPublicTeams(db);
    assert.deepEqual(pub.herren.flatMap((t) => t.players.map((p) => [t.id, p.id, p.secondary])).sort(), [[a, inA.personId, true], [b, inA.personId, undefined]]);

    // Hauptteam weg → das verbleibende Team wird Hauptteam; die Person bleibt.
    await deletePlayer(db, inB.id);
    assert.deepEqual((await listPlayers(db)).map((r) => [r.id, r.isPrimary]), [[inA.id, true]]);
    await createPlayer(db, { ...input, team_id: b }, 1000);
    await deleteTeam(db, a);
    assert.deepEqual((await listPlayers(db)).map((r) => [r.teamId, r.isPrimary]), [[b, true]]);
    assert.equal((await db.selectFrom("person").select("id").execute()).length, 2);
  } finally {
    await close();
  }
});

test("Ohne mytennis-ID: bekannte Person wird per Name wiederverwendet, Namensgleiche brauchen die ID", async () => {
  const { db, close } = await openTestDb();
  try {
    const team = { gender: "Herren", category: "Aktiv", liga: "NLC" };
    const { id: a } = await db.insertInto("team").values(team).returning("id").executeTakeFirstOrThrow();
    const { id: b } = await db.insertInto("team").values({ ...team, liga: "1. Liga" }).returning("id").executeTakeFirstOrThrow();
    // Two-word name: a new person would trigger the (blocked) MyTennis search, a known one must not.
    await createPlayer(db, { name: "Beat Weg", klassierung: "R3", mytennisId: "777", team_id: a, captain_status: 0 }, 1000);
    await createPlayer(db, { name: "Beat Weg", klassierung: "", mytennisId: "", team_id: b, captain_status: 0 }, 1000);
    const rows = await listPlayers(db);
    assert.deepEqual(rows.map((r) => [r.teamId, r.mytennisId, r.klassierung]).sort(), [[a, "777", "R3"], [b, "777", "R3"]]);
    assert.equal(new Set(rows.map((r) => r.personId)).size, 1);
    assert.equal((await db.selectFrom("player_registry").select("id").execute()).length, 1, "kein zweiter Registereintrag");

    // An import rewrote the registry name (middle name): the person's own name still finds it.
    await db.updateTable("player_registry").set({ name_key: "beat hans weg" }).execute();
    const { id: c } = await db.insertInto("team").values({ ...team, liga: "2. Liga" }).returning("id").executeTakeFirstOrThrow();
    await createPlayer(db, { name: "Beat Weg", klassierung: "", mytennisId: "", team_id: c, captain_status: 0 }, 1000);
    assert.equal(new Set((await listPlayers(db)).map((r) => r.personId)).size, 1);

    // A second, different Beat Weg (own ID) exists: by name alone it is ambiguous.
    await createPlayer(db, { name: "Beat Weg", klassierung: "R9", mytennisId: "888", team_id: b, captain_status: 0 }, 1000);
    await assert.rejects(
      createPlayer(db, { name: "Beat Weg", klassierung: "", mytennisId: "", team_id: a, captain_status: 0 }, 1000),
      /mehrere Personen namens Beat Weg/,
    );
  } finally {
    await close();
  }
});

test("Fremde mytennis-ID: 409 bevor etwas geschrieben wird", async () => {
  const { db, close } = await openTestDb();
  try {
    const { id: teamId } = await db.insertInto("team").values({ gender: "Damen", category: "Aktiv", liga: "NLC" }).returning("id").executeTakeFirstOrThrow();
    await createPlayer(db, { name: "Anna Eins", klassierung: "R5", mytennisId: "111", team_id: teamId, captain_status: 0 }, 1000);
    await createPlayer(db, { name: "Berta Zwei", klassierung: "R2", mytennisId: "222", team_id: teamId, captain_status: 0 }, 1000);
    const before = await listPlayers(db);
    const anna = before.find((p) => p.name === "Anna Eins")!;
    await assert.rejects(
      updatePlayer(db, anna.id, { name: "Anna Neu", klassierung: "R1", mytennisId: "222", team_id: teamId, captain_status: 1 }, 1000),
      /anderen Person/,
    );
    assert.deepEqual(await listPlayers(db), before, "weder Name, Captain noch Bertas Registereintrag geändert");
  } finally {
    await close();
  }
});
