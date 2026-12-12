import assert from "node:assert/strict";
import { test } from "node:test";
import type { TcwDb } from "../db/kysely.js";
import { openTestDb } from "../db/test-db.js";
import { upsertPlayer, resolveUrlByNameKey, resolveUrlsForNames, listMembers, setMembership } from "./player-registry.js";
import { playerNameKey } from "@tcw/shared";

async function withDb(fn: (db: TcwDb) => Promise<void>): Promise<void> {
  const { db, close } = await openTestDb();
  try {
    await fn(db);
  } finally {
    await close();
  }
}
function rows(db: TcwDb): Promise<Array<Record<string, unknown>>> {
  return db.selectFrom("player_registry").selectAll().orderBy("id").execute();
}

test("upsertPlayer: merge per mytennis_id, egal welche Namensreihenfolge", () =>
  withDb(async (db) => {
    await upsertPlayer(db, { name: "Rauch Markus (R4)", url: "https://www.mytennis.ch/de/spieler/177712" });
    await upsertPlayer(db, { name: "Markus Rauch", url: "https://www.mytennis.ch/de/spieler/177712", klassierung: "R4" });
    const all = await rows(db);
    assert.equal(all.length, 1);
    assert.equal(all[0]!.mytennis_id, "177712");
    assert.equal(all[0]!.profile_url, "https://www.mytennis.ch/de/spieler/177712");
    assert.equal(all[0]!.klassierung, "R4");
  }));

test("upsertPlayer: nur Name (ohne URL) legt name-only-Zeile an, URL reichert spaeter an", () =>
  withDb(async (db) => {
    await upsertPlayer(db, { name: "Kramer Sophia (R6)" });
    let all = await rows(db);
    assert.equal(all.length, 1);
    assert.equal(all[0]!.mytennis_id, null);
    await upsertPlayer(db, { name: "Sophia Kramer", url: "https://www.mytennis.ch/de/spieler/19806736" });
    all = await rows(db);
    assert.equal(all.length, 1, "name-only-Zeile wird per name_key angereichert, nicht dupliziert");
    assert.equal(all[0]!.mytennis_id, "19806736");
  }));

test("upsertPlayer: unsichere URL wird ignoriert", () =>
  withDb(async (db) => {
    await upsertPlayer(db, { name: "Foo Bar", url: "https://evil.example/de/spieler/1" });
    const all = await rows(db);
    assert.equal(all.length, 1);
    assert.equal(all[0]!.mytennis_id, null);
    assert.equal(all[0]!.profile_url, null);
  }));

test("upsertPlayer: Import degradiert Mitgliedschaft nicht (kein Downgrade 1 -> 0)", () =>
  withDb(async (db) => {
    const url = "https://www.mytennis.ch/de/spieler/500001";
    await upsertPlayer(db, { name: "Muster Anna", url, member: true, memberSource: "roster" });
    await upsertPlayer(db, { name: "Muster Anna", url, member: false });
    const all = await rows(db);
    assert.equal(all.length, 1);
    assert.equal(all[0]!.is_tcw_member, 1);
    assert.equal(all[0]!.member_source, "roster");
  }));

test("upsertPlayer: admin-Quelle wird von Import nicht durch andere Quelle ueberschrieben", () =>
  withDb(async (db) => {
    const url = "https://www.mytennis.ch/de/spieler/500002";
    await upsertPlayer(db, { name: "Muster Bruno", url, member: true, memberSource: "admin" });
    await upsertPlayer(db, { name: "Muster Bruno", url, member: true, memberSource: "ic-home" });
    const all = await rows(db);
    assert.equal(all.length, 1);
    assert.equal(all[0]!.member_source, "admin");
  }));

test("upsertPlayer: admin-Quelle verhindert auch Downgrade der Mitgliedschaft", () =>
  withDb(async (db) => {
    const url = "https://www.mytennis.ch/de/spieler/500003";
    await upsertPlayer(db, { name: "Muster Clara", url, member: true, memberSource: "admin" });
    await upsertPlayer(db, { name: "Muster Clara", url, member: false });
    const all = await rows(db);
    assert.equal(all.length, 1);
    assert.equal(all[0]!.is_tcw_member, 1);
    assert.equal(all[0]!.member_source, "admin");
  }));

test("upsertPlayer: Werden einer Person neu Mitglied setzt die member_source", () =>
  withDb(async (db) => {
    const url = "https://www.mytennis.ch/de/spieler/500004";
    await upsertPlayer(db, { name: "Muster David", url });
    await upsertPlayer(db, { name: "Muster David", url, member: true, memberSource: "ic-home" });
    const all = await rows(db);
    assert.equal(all.length, 1);
    assert.equal(all[0]!.is_tcw_member, 1);
    assert.equal(all[0]!.member_source, "ic-home");
  }));

test("upsertPlayer: liefert die player_registry.id zurueck; gleicher Spieler -> gleiche id, andere Spieler -> andere id", () =>
  withDb(async (db) => {
    const idFirstInsert = await upsertPlayer(db, { name: "Muster Erika", url: "https://www.mytennis.ch/de/spieler/700001" });
    assert.equal(typeof idFirstInsert, "number");
    const idSameUpdate = await upsertPlayer(db, { name: "Erika Muster", url: "https://www.mytennis.ch/de/spieler/700001", klassierung: "R5" });
    assert.equal(idSameUpdate, idFirstInsert, "Upsert desselben Spielers (gleiche mytennis-URL) liefert dieselbe id");
    const idOtherPlayer = await upsertPlayer(db, { name: "Muster Franz", url: "https://www.mytennis.ch/de/spieler/700002" });
    assert.notEqual(idOtherPlayer, idFirstInsert, "Anderer Spieler liefert eine andere id");
  }));

test("resolveUrlByNameKey: eindeutiger Treffer liefert URL", () =>
  withDb(async (db) => {
    await upsertPlayer(db, { name: "Rauch Markus (R4)", url: "https://www.mytennis.ch/de/spieler/177712" });
    assert.equal(await resolveUrlByNameKey(db, playerNameKey("Markus Rauch")), "https://www.mytennis.ch/de/spieler/177712");
    assert.equal(await resolveUrlByNameKey(db, playerNameKey("Unbekannt Person")), null);
  }));

test("resolveUrlByNameKey: mehrdeutiger name_key -> null (kein Rateversuch)", () =>
  withDb(async (db) => {
    await upsertPlayer(db, { name: "Peter Meier", url: "https://www.mytennis.ch/de/spieler/111" });
    await upsertPlayer(db, { name: "Meier Peter", url: "https://www.mytennis.ch/de/spieler/222" });
    // gleicher name_key, zwei verschiedene IDs -> ambig
    assert.equal(await resolveUrlByNameKey(db, playerNameKey("Peter Meier")), null);
  }));

test("resolveUrlsForNames: Bulk-Map nur mit eindeutigen Treffern", () =>
  withDb(async (db) => {
    await upsertPlayer(db, { name: "Weiss Xenia (R5)", url: "https://www.mytennis.ch/de/spieler/19786267" });
    await upsertPlayer(db, { name: "Kramer Sophia (R6)" }); // ohne URL
    await upsertPlayer(db, { name: "Peter Meier", url: "https://www.mytennis.ch/de/spieler/111" });
    await upsertPlayer(db, { name: "Meier Peter", url: "https://www.mytennis.ch/de/spieler/222" });
    const map = await resolveUrlsForNames(db, ["Xenia Weiss", "Sophia Kramer", "", "Peter Meier", "Weiss Xenia"]);
    // ambiguous name_key (two URLs) and a name without URL get no link; a repeated name counts once
    assert.deepEqual(map, { [playerNameKey("Weiss Xenia")]: "https://www.mytennis.ch/de/spieler/19786267" });
    assert.deepEqual(await resolveUrlsForNames(db, []), {});
  }));

test("setMembership: admin schaltet an/aus, Import ueberschreibt admin nicht", () =>
  withDb(async (db) => {
    await upsertPlayer(db, { name: "Bea Muster", url: "https://www.mytennis.ch/de/spieler/600" });
    const { id } = await db.selectFrom("player_registry").select("id").executeTakeFirstOrThrow();
    await setMembership(db, id, true);
    assert.equal((await listMembers(db)).length, 1);
    await setMembership(db, id, false);
    await upsertPlayer(db, { name: "Bea Muster", url: "https://www.mytennis.ch/de/spieler/600", member: true, memberSource: "ic-home" });
    assert.equal((await listMembers(db)).length, 0, "admin-off bleibt trotz ic-home-Import");
  }));

test("upsertPlayer: ein Namensschlüssel als Name ueberschreibt einen bereits vorhandenen echten Anzeigenamen nicht", () =>
  withDb(async (db) => {
    const url = "https://www.mytennis.ch/de/spieler/800001";
    await upsertPlayer(db, { name: "Manuel Rüede", url });
    await upsertPlayer(db, { name: playerNameKey("Manuel Rüede"), url });
    const all = await rows(db);
    assert.equal(all.length, 1);
    assert.equal(all[0]!.display_name, "Manuel Rüede");
  }));

test("upsertPlayer: name_key zuerst (neue Zeile), danach echter Name -> display_name wird der echte Name", () =>
  withDb(async (db) => {
    const url = "https://www.mytennis.ch/de/spieler/800002";
    await upsertPlayer(db, { name: playerNameKey("Manuel Rüede"), url });
    let all = await rows(db);
    assert.equal(all.length, 1);
    assert.equal(all[0]!.display_name, playerNameKey("Manuel Rüede"), "neue Zeile: bester verfuegbarer Name ist der Key selbst");
    await upsertPlayer(db, { name: "Manuel Rüede", url });
    all = await rows(db);
    assert.equal(all.length, 1);
    assert.equal(all[0]!.display_name, "Manuel Rüede");
  }));

test("listMembers: Filter nach Namensteil, alphabetisch", () =>
  withDb(async (db) => {
    await upsertPlayer(db, { name: "Zoe Adler", member: true, memberSource: "roster" });
    await upsertPlayer(db, { name: "Alex Adler", member: true, memberSource: "roster" });
    await upsertPlayer(db, { name: "Tom Baumann", member: true, memberSource: "roster" });
    const adlers = (await listMembers(db, { query: "adler" })).map((m) => m.displayName);
    assert.deepEqual(adlers, ["Alex Adler", "Zoe Adler"]);
  }));

test("upsertPlayer: Klassierung und Setzposition gehoeren nicht in den Anzeigenamen", () =>
  withDb(async (db) => {
    await upsertPlayer(db, { name: "(1) Rauch Markus (R4)", url: "https://www.mytennis.ch/de/spieler/800003" });
    assert.equal((await rows(db))[0]!.display_name, "Rauch Markus");
  }));

test("upsertPlayer: ein Import ueberschreibt den Kadernamen eines Mitglieds nicht", () =>
  withDb(async (db) => {
    const url = "https://www.mytennis.ch/de/spieler/800004";
    await upsertPlayer(db, { name: "Lorena Roth", url, member: true, memberSource: "roster" });
    await upsertPlayer(db, { name: "Roth Lorena (R5)", url, klassierung: "R5" });
    const all = await rows(db);
    assert.equal(all.length, 1);
    assert.equal(all[0]!.display_name, "Lorena Roth");
    assert.equal(all[0]!.klassierung, "R5", "die Klassierung aus dem Import kommt trotzdem an");
  }));

test("listMembers: Backslash im Suchtext ist ein normales Zeichen (PostgreSQL-LIKE nutzt ihn als Escape)", () =>
  withDb(async (db) => {
    await upsertPlayer(db, { name: "Back\\slash Muster", member: true, memberSource: "roster" });
    await upsertPlayer(db, { name: "Backs Muster", member: true, memberSource: "roster" });
    const hits = (await listMembers(db, { query: "back\\s" })).map((m) => m.displayName);
    assert.deepEqual(hits, ["Back\\slash Muster"]);
  }));

test("upsertPlayer: gleichzeitige Aufrufe für denselben Namen legen nur eine Zeile an", () =>
  withDb(async (db) => {
    const ids = await Promise.all(Array.from({ length: 5 }, () => upsertPlayer(db, { name: "Gleichzeitig Gustav" })));
    assert.equal(new Set(ids).size, 1);
    assert.equal((await rows(db)).length, 1);
  }));

test("upsertPlayer: Turnier-Klassierung füllt nur eine leere, überschreibt die aktuelle nicht", () =>
  withDb(async (db) => {
    const url = "https://www.mytennis.ch/de/spieler/424242";
    await upsertPlayer(db, { name: "Turnier Tina", url, klassierungIfEmpty: true, klassierung: "R7" });
    assert.equal((await rows(db))[0]!.klassierung, "R7");
    await upsertPlayer(db, { name: "Turnier Tina", url, klassierung: "R5" });
    await upsertPlayer(db, { name: "Turnier Tina", url, klassierungIfEmpty: true, klassierung: "R7" });
    assert.equal((await rows(db))[0]!.klassierung, "R5");
  }));
