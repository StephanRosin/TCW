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

    // Personen bleiben unberührt (in diesem Test nie befüllt).
    const playersCount = await db.selectFrom("person").select((eb) => eb.fn.countAll<number>().as("n")).executeTakeFirstOrThrow();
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

test("applyRegistryKlassierung: stellt einen veralteten Registerwert wieder her, ohne ihn erneut zu protokollieren", async () => {
  const { db, close } = await openTestDb();
  try {
    const url = "https://www.mytennis.ch/de/spieler/54321";
    const id = await upsertPlayer(db, { name: "Beat Beispiel", url, klassierung: "R4" });
    const row = { id, display_name: "Beat Beispiel", profile_url: url, klassierung: "R4" };
    assert.equal(await applyRegistryKlassierung(db, row, "R5"), true);
    // Ein Import setzt das Register auf den alten Wert zurück, das Protokoll bleibt bei R5.
    await db.updateTable("player_registry").set({ klassierung: "R4" }).where("id", "=", id).execute();
    assert.equal(await applyRegistryKlassierung(db, row, "R5"), true);
    const { klassierung } = await db.selectFrom("player_registry").select("klassierung").where("id", "=", id).executeTakeFirstOrThrow();
    assert.equal(klassierung, "R5");
    const log = await db.selectFrom("ranking_changes").select(["old_klassierung", "new_klassierung"]).execute();
    assert.deepEqual(log, [{ old_klassierung: "R4", new_klassierung: "R5" }]);
    // Eine echte neue Änderung wird weiter protokolliert.
    assert.equal(await applyRegistryKlassierung(db, { ...row, klassierung: "R5" }, "R6"), true);
    assert.equal((await db.selectFrom("ranking_changes").select("id").execute()).length, 2);
  } finally {
    await close();
  }
});
