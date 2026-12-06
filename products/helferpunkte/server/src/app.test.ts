import assert from "node:assert/strict";
import { test } from "node:test";
import type { HelferAuswertung, HelferDaten } from "@tcw/shared";
import { ordneZu, pruefeTeams, uebernimmTeams, type ExternesTeam } from "./abgleich.js";
import { buildAdminApp, buildPublicApp } from "./app.js";
import { ladeDaten, openHelferDb, speichereKonfiguration, speicherePerson } from "./db.js";
import { openHelferTestDb } from "./test-db.js";

const KONFIG = {
  saison: "2026",
  regeln: { basisZiel: 10, basisEinzel: 4, beteiligungProzent: 70 },
  events: [
    { name: "Opening", datum: "4.4.", punkte: 1 },
    { name: "Waidcup", datum: "17.–26.7.", punkte: 2 },
  ],
  teams: [],
};

const team = (id: number, title: string, players: Array<[number, string]>, category = "Aktiv"): ExternesTeam => ({
  id,
  title,
  gender: title.startsWith("Damen") ? "Damen" : "Herren",
  category,
  // der erste Spieler ist Captain, wie meist auf tcw.sterostxc.ch
  players: players.map(([pid, name], i) => ({ id: pid, name, captainStatus: i === 0 ? 1 : 0 })),
});

test("Zuordnung: Spieler-ID vor Name vor Tippfehler, jede Person nur einmal", () => {
  const personen = [
    { id: 1, name: "Anna Muster", spielerId: 50 },
    { id: 2, name: "Laura-Andreea Sirbu", spielerId: null },
    { id: 3, name: "Muster Beat", spielerId: null },
    { id: 4, name: "Jan Meier", spielerId: null },
    { id: 5, name: "Jan Meyer", spielerId: null },
  ];
  const treffer = ordneZu(personen, [
    { id: 50, name: "Anna Muster-Neu" },
    { id: 51, name: "Beat Muster" },
    { id: 52, name: "Laura-Andreaa Sîrbu" },
    { id: 53, name: "Jan Maier" },
  ]);
  assert.deepEqual(treffer.get(50), { personId: 1, unscharf: false });
  assert.deepEqual(treffer.get(51), { personId: 3, unscharf: false });
  assert.deepEqual(treffer.get(52), { personId: 2, unscharf: true });
  assert.equal(treffer.has(53), false, "zwei ähnliche Kandidaten: lieber keine Zuordnung als die falsche");
});

test("Abgleich verlangt das bekannte Format und mindestens ein Team", () => {
  assert.throws(() => pruefeTeams({ teams: [] }), /damen/);
  assert.throws(() => pruefeTeams({ damen: [], herren: [] }), /keine Teams/);
  assert.throws(() => pruefeTeams({ damen: [{ id: 1, title: "x" }], herren: [] }), /unerwartetes Format/);
});

test("Abgleich bricht bei nur leeren Teams ab und nimmt bei zwei Teams das Hauptteam", async () => {
  assert.throws(() => pruefeTeams({ damen: [team(1, "Damen Aktiv NLC", [])], herren: [] }), /nur leere Teams/);
  const { db, close } = await openHelferTestDb();
  try {
    const zweitteam = team(14, "Herren 45+ 2. Liga", [[11, "Beat Weg"]], "45+");
    zweitteam.players[0]!.secondary = true;
    await uebernimmTeams(db, [team(1, "Herren Aktiv NLB", [[11, "Beat Weg"]]), zweitteam]);
    const daten = await ladeDaten(db);
    const beat = daten.personen.find((p) => p.spielerId === 11)!;
    assert.equal(daten.teams.find((t) => t.id === beat.teamId)!.name, "Herren Aktiv NLB");
    assert.equal(daten.personen.length, 1);
    // Captain of both teams, also where the team is only his second.
    assert.deepEqual(daten.teams.map((t) => t.captain), ["Beat Weg", "Beat Weg"]);

    // Only secondary entries (no Hauptteam marked): the person keeps the first team instead of being dropped.
    const nurZweit = team(1, "Herren Aktiv NLB", [[11, "Beat Weg"]]);
    nurZweit.players[0]!.secondary = true;
    await uebernimmTeams(db, [nurZweit, zweitteam]);
    const danach = await ladeDaten(db);
    const beat2 = danach.personen.find((p) => p.spielerId === 11)!;
    assert.deepEqual([danach.teams.find((t) => t.id === beat2.teamId)!.name, beat2.teamVerloren], ["Herren Aktiv NLB", false]);
  } finally {
    await close();
  }
});

test("Abgleich übernimmt Teams, legt Fehlende an und meldet verlorene Zuordnungen", async () => {
  const { db, close } = await openHelferTestDb();
  try {
    const anna = await speicherePerson(db, null, { nachname: "Muster", vorname: "Anna", eventIds: [] });
    const beat = await speicherePerson(db, null, { nachname: "Weg", vorname: "Beat", eventIds: [] });
    await uebernimmTeams(db, [team(1, "Damen Aktiv NLC", [[10, "Anna Muster"]]), team(14, "Herren 45+ 2. Liga", [[11, "Beat Weg"]], "45+")]);

    const bericht = await uebernimmTeams(db, [team(1, "Damen Aktiv NLC", [[10, "Anna Muster"], [12, "Clara von Arx"]])]);
    const daten = await ladeDaten(db);
    assert.deepEqual(daten.teams.map((t) => [t.name, t.einzel]), [["Damen Aktiv NLC", 4]]);
    assert.equal(daten.personen.find((p) => p.id === anna)!.teamId, daten.teams[0]!.id);
    const verloren = daten.personen.find((p) => p.id === beat)!;
    assert.deepEqual([verloren.teamId, verloren.teamVerloren], [null, true]);
    assert.deepEqual(bericht.neuAngelegt, ["Clara von Arx"]);
    const clara = daten.personen.find((p) => p.spielerId === 12)!;
    assert.deepEqual([clara.vorname, clara.nachname], ["Clara von", "Arx"]);
  } finally {
    await close();
  }
});

test("Umbenennungen und doppelte Teamnamen laufen über die Team-ID", async () => {
  const { db, close } = await openHelferTestDb();
  try {
    await uebernimmTeams(db, [team(7, "Herren Aktiv NLC", [[1, "Anna Muster"]]), team(8, "Herren Aktiv 1. Liga", [[2, "Beat Weg"]])]);
    const vorher = await ladeDaten(db);
    const nlcId = vorher.personen.find((p) => p.spielerId === 1)!.teamId!;
    await db.updateTable("teams").set({ einzel: 5 }).where("id", "=", nlcId).execute();

    // Abstieg: Team 7 heisst jetzt wie Team 8
    await uebernimmTeams(db, [team(7, "Herren Aktiv 1. Liga", [[1, "Anna Muster"]]), team(8, "Herren Aktiv 1. Liga", [[2, "Beat Weg"]])]);
    const nachher = await ladeDaten(db);
    assert.equal(nachher.teams.length, 2);
    const team7 = nachher.teams.find((t) => t.id === nlcId)!;
    assert.deepEqual([team7.name, team7.einzel], ["Herren Aktiv 1. Liga", 5], "gleiche Zeile, neuer Name, Einzel bleiben");
    assert.equal(nachher.personen.find((p) => p.spielerId === 1)!.teamId, nlcId);
    assert.notEqual(nachher.personen.find((p) => p.spielerId === 2)!.teamId, nlcId);
  } finally {
    await close();
  }
});

test("Admin pflegt Konfiguration und Einsätze, öffentlich gibt es nur Summen", async () => {
  const { db, close } = await openHelferTestDb();
  try {
    const admin = await buildAdminApp(db);
    const oeffentlich = await buildPublicApp(db);

    const konfig = await admin.inject({ method: "PUT", url: "/api/admin/konfiguration", payload: KONFIG });
    assert.equal(konfig.statusCode, 200);
    const [opening, waidcup] = konfig.json<HelferDaten>().events;
    await uebernimmTeams(db, [team(1, "Damen Aktiv 2. Liga", [[10, "Anna Muster"]])]);
    const anna = (await ladeDaten(db)).personen[0]!;

    const geaendert = await admin.inject({
      method: "PUT",
      url: `/api/admin/personen/${anna.id}`,
      payload: { nachname: "Muster", vorname: "Anna", eventIds: [opening!.id, waidcup!.id] },
    });
    assert.equal(geaendert.statusCode, 200);
    // Ein mitgeschicktes teamId verwirft die Schema-Prüfung; das Team bleibt das aus dem Abgleich.
    await admin.inject({
      method: "PUT",
      url: `/api/admin/personen/${anna.id}`,
      payload: { nachname: "Muster", vorname: "Anna", eventIds: [opening!.id, waidcup!.id], teamId: null },
    });
    assert.equal((await ladeDaten(db)).personen[0]!.teamId, anna.teamId, "Team ist im Admin nicht änderbar");

    const antwort = await oeffentlich.inject({ url: "/api/auswertung" });
    assert.ok(antwort.headers["x-ratelimit-limit"], "öffentliche API ist rate-limitiert");
    const auswertung = antwort.json<HelferAuswertung>();
    assert.equal(auswertung.teams[0]!.punkte, 3);
    assert.equal(auswertung.teams[0]!.captain, "Anna Muster");
    const { captain: _, ...ohneCaptain } = auswertung.teams[0]!;
    assert.ok(!JSON.stringify({ ...auswertung, teams: [ohneCaptain] }).includes("Muster"), "öffentlich ist nur der Captain namentlich");
    assert.equal((await oeffentlich.inject({ url: "/api/admin/daten" })).statusCode, 404);

    // Event löschen nimmt seine Einsätze mit; Einzel eines Teams sind änderbar.
    const teamId = (await ladeDaten(db)).teams[0]!.id;
    const neu = { ...KONFIG, events: [{ ...KONFIG.events[0], id: opening!.id }], teams: [{ id: teamId, einzel: 5 }] };
    assert.equal((await admin.inject({ method: "PUT", url: "/api/admin/konfiguration", payload: neu })).statusCode, 200);
    const stand = (await oeffentlich.inject({ url: "/api/auswertung" })).json<HelferAuswertung>().teams[0]!;
    assert.deepEqual([stand.punkte, stand.ziel], [1, 12.5]);

    const unbekanntesEvent = await admin.inject({
      method: "PUT",
      url: `/api/admin/personen/${anna.id}`,
      payload: { nachname: "Muster", vorname: "Anna", eventIds: [999] },
    });
    assert.equal(unbekanntesEvent.statusCode, 400);
  } finally {
    await close();
  }
});

test("Importe schreiben Konfiguration und Personen in einer gemeinsamen Transaktion", async () => {
  const { db, close } = await openHelferTestDb();
  try {
    await assert.rejects(
      db.transaction().execute(async (trx) => {
        await speichereKonfiguration(trx, KONFIG);
        const [opening] = (await ladeDaten(trx)).events;
        await speicherePerson(trx, null, { nachname: "Muster", vorname: "Anna", eventIds: [opening!.id, opening!.id] });
        assert.deepEqual((await ladeDaten(trx)).personen.map((p) => p.eventIds), [[opening!.id]]);
        throw new Error("abbrechen");
      }),
      /abbrechen/,
    );
    const daten = await ladeDaten(db);
    assert.deepEqual([daten.events.length, daten.personen.length], [0, 0], "alles in derselben Transaktion zurückgerollt");
  } finally {
    await close();
  }
});

test("openHelferDb: ohne DATABASE_URL kein Start (die SQLite-Datei ist nur noch Archiv)", () => {
  assert.throws(() => openHelferDb(""), /DATABASE_URL fehlt/);
});
