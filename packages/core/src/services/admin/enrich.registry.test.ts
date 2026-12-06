import assert from "node:assert/strict";
import { test } from "node:test";
import { openTestDb } from "../../db/test-db.js";
import { listMembers, upsertPlayer } from "../player-registry.js";

// enrich.ts schreibt nach dem Setzen von myTennisID zusätzlich ins Register.
// Da enrichPlayer eine Netzwerksuche macht, testen wir die Register-Spiegelung
// über die exportierte Hilfsfunktion syncPlayerToRegistry (siehe Implementierung).
import { applyRegistryKlassierung, selectKlassierungCandidates, syncPlayerToRegistry } from "./enrich.js";

test("syncPlayerToRegistry: Kaderspieler wird Mitglied mit URL", async () => {
  const { db, close } = await openTestDb();
  try {
    await syncPlayerToRegistry(db, { name: "Emma Hubeková", klassierung: "R1", myTennisID: "https://www.mytennis.ch/de/spieler/19824051" });
    const members = await listMembers(db);
    assert.equal(members.length, 1);
    assert.equal(members[0]!.profileUrl, "https://www.mytennis.ch/de/spieler/19824051");
  } finally {
    await close();
  }
});

test("applyRegistryKlassierung: schreibt Register + Log bei echter Änderung, players bleibt unberührt", async () => {
  const { db, close } = await openTestDb();
  try {
    const registryId = await upsertPlayer(db, {
      name: "Anna Muster",
      url: "https://www.mytennis.ch/de/spieler/12345",
      klassierung: "R7",
    });
    assert.ok(registryId > 0);

    const row = {
      id: registryId,
      display_name: "Anna Muster",
      profile_url: "https://www.mytennis.ch/de/spieler/12345",
      klassierung: "R7",
    };

    const changed = await applyRegistryKlassierung(db, row, "R9");
    assert.equal(changed, true);

    const registryRow = await db
      .selectFrom("player_registry")
      .select("klassierung")
      .where("id", "=", registryId)
      .executeTakeFirstOrThrow();
    assert.equal(registryRow.klassierung, "R9");

    const changes = await db
      .selectFrom("ranking_changes")
      .select(["player_id", "player_name", "myTennisID", "old_klassierung", "new_klassierung"])
      .orderBy("id")
      .execute();
    assert.equal(changes.length, 1);
    assert.deepEqual(changes[0], {
      player_id: registryId,
      player_name: "Anna Muster",
      myTennisID: "https://www.mytennis.ch/de/spieler/12345",
      old_klassierung: "R7",
      new_klassierung: "R9",
    });

    // Zweiter Aufruf mit derselben Klassierung: keine Änderung, kein neuer Log-Eintrag.
    const unchanged = await applyRegistryKlassierung(db, { ...row, klassierung: "R9" }, "R9");
    assert.equal(unchanged, false);
    const changesAfter = await db.selectFrom("ranking_changes").select((eb) => eb.fn.countAll<number>().as("n")).executeTakeFirstOrThrow();
    assert.equal(changesAfter.n, 1);

    // players-Tabelle bleibt komplett unberührt (in diesem Test nie befüllt).
    const playersCount = await db.selectFrom("players").select((eb) => eb.fn.countAll<number>().as("n")).executeTakeFirstOrThrow();
    assert.equal(playersCount.n, 0);
  } finally {
    await close();
  }
});

test("selectKlassierungCandidates: alle Register-Einträge mit Profil-URL (Mitglieder und Nicht-Mitglieder)", async () => {
  const { db, close } = await openTestDb();
  try {
    await upsertPlayer(db, {
      name: "Mia Mitglied",
      url: "https://www.mytennis.ch/de/spieler/11111",
      member: true,
      memberSource: "roster",
    });
    await upsertPlayer(db, {
      name: "Nico Nichtmitglied",
      url: "https://www.mytennis.ch/de/spieler/22222",
    });
    await upsertPlayer(db, {
      name: "Ohne Url Mitglied",
      member: true,
      memberSource: "roster",
    });

    const candidates = await selectKlassierungCandidates(db);
    assert.equal(candidates.length, 2);
    const names = candidates.map((c) => c.display_name).sort();
    assert.deepEqual(names, ["Mia Mitglied", "Nico Nichtmitglied"]);
  } finally {
    await close();
  }
});
