import assert from "node:assert/strict";
import { test } from "node:test";
import { auswerten, type HelferAuswertung, type HelferDaten } from "@tcw/shared";
import { openPgKysely, saveDay, saveEvent, TCW_SEARCH_PATH, type TcwDb, type TcwSchema } from "@tcw/core";
import { pruefeTeams, uebernimmTeams, type ExternesTeam } from "./abgleich.js";
import { buildAdminApp, buildPublicApp } from "./app.js";
import { ladeDaten, openHelferDb, setzeEinstellung } from "./db.js";
import { openHelferTestDb } from "./test-db.js";

const REGELN = { basisZiel: 10, basisEinzel: 4, beteiligungProzent: 70 };

const team = (id: number, title: string, players: Array<[number, string]>, category = "Aktiv"): ExternesTeam => ({
  id,
  title,
  gender: title.startsWith("Damen") ? "Damen" : "Herren",
  category,
  // der erste Spieler ist Captain, wie meist auf tcw.sterostxc.ch
  players: players.map(([pid, name], i) => ({ id: pid, name, captainStatus: i === 0 ? 1 : 0 })),
});

test("Abgleich verlangt das bekannte Format und mindestens ein Team", () => {
  assert.throws(() => pruefeTeams({ teams: [] }), /damen/);
  assert.throws(() => pruefeTeams({ damen: [], herren: [] }), /keine Teams/);
  assert.throws(() => pruefeTeams({ damen: [{ id: 1, title: "x" }], herren: [] }), /unerwartetes Format/);
});

test("Abgleich übernimmt Teams und Captains, auch eines Zweitteams, und meldet Spieler", async () => {
  assert.throws(() => pruefeTeams({ damen: [team(1, "Damen Aktiv NLC", [])], herren: [] }), /nur leere Teams/);
  const { db, close } = await openHelferTestDb();
  try {
    const zweitteam = team(14, "Herren 45+ 2. Liga", [[11, "Beat Weg"]], "45+");
    zweitteam.players[0]!.secondary = true;
    const bericht = await uebernimmTeams(db, [team(1, "Herren Aktiv NLB", [[11, "Beat Weg"], [12, "Carl Probe"]]), zweitteam]);
    assert.equal(bericht.spieler, 2, "Spieler einmal gezählt, auch in zwei Teams");
    const daten = await ladeDaten(db);
    assert.deepEqual(daten.teams.map((t) => [t.name, t.captain]), [["Herren Aktiv NLB", "Beat Weg"], ["Herren 45+ 2. Liga", "Beat Weg"]]);
  } finally {
    await close();
  }
});

test("Zwei gleichzeitige Abgleiche legen ein neues Team einmal an, ohne Fehler", async () => {
  const { db, close } = await openHelferTestDb();
  try {
    const teams = [team(21, "Damen Aktiv 1. Liga", [[30, "Anna Muster"]])];
    await Promise.all([uebernimmTeams(db, teams), uebernimmTeams(db, teams)]);
    assert.equal((await ladeDaten(db)).teams.length, 1);
  } finally {
    await close();
  }
});

test("Umbenennungen und doppelte Teamnamen laufen über die Team-ID, Einzel bleiben", async () => {
  const { db, close } = await openHelferTestDb();
  try {
    await uebernimmTeams(db, [team(7, "Herren Aktiv NLC", [[1, "Anna Muster"]]), team(8, "Herren Aktiv 1. Liga", [[2, "Beat Weg"]])]);
    const nlcId = (await ladeDaten(db)).teams[0]!.id;
    await db.updateTable("teams").set({ einzel: 5 }).where("id", "=", nlcId).execute();
    // Abstieg: Team 7 heisst jetzt wie Team 8
    await uebernimmTeams(db, [team(7, "Herren Aktiv 1. Liga", [[1, "Anna Muster"]]), team(8, "Herren Aktiv 1. Liga", [[2, "Beat Weg"]])]);
    const nachher = await ladeDaten(db);
    assert.equal(nachher.teams.length, 2);
    // A team leaves the list while archive rows still point at it (live: every old person has a team).
    await db.insertInto("personen").values({ nachname: "Archiv", vorname: "Alt", team_id: nlcId }).execute();
    const bericht = await uebernimmTeams(db, [team(8, "Herren Aktiv 1. Liga", [[2, "Beat Weg"]])]);
    assert.deepEqual([bericht.teams, (await ladeDaten(db)).teams.length], [1, 1]);
    assert.deepEqual(nachher.teams.find((t) => t.id === nlcId), { id: nlcId, name: "Herren Aktiv 1. Liga", einzel: 5, captain: "Anna Muster" });
  } finally {
    await close();
  }
});

/** Helper data as the TCW admin writes it (superuser connection); the app reads it as tcw_helfer. */
async function seedHelferdaten(url: string) {
  const core: TcwDb = openPgKysely<TcwSchema>({ connectionString: url, searchPath: [...TCW_SEARCH_PATH] });
  try {
    const now = new Date("2027-03-01T08:00:00Z");
    const team = async (liga: string) => (await core.insertInto("team").values({ gender: "Damen", category: "Aktive", liga }).returning("id").executeTakeFirstOrThrow()).id;
    const [coreTeam, ohneHp] = [await team("2. Liga"), await team("3. Liga")];
    const person = async (name: string, kind = "member") => (await core.insertInto("person").values({ name, kind }).returning("id").executeTakeFirstOrThrow()).id;
    const [anna, ben, gast, weg] = [await person("Anna Muster"), await person("Ben Kader"), await person("Gina Gast", "guest"), await person("Rolf Abgemeldet")];
    const [gustav, nora, otto] = [await person("Gustav Gastspieler", "guest"), await person("Nora Dritt"), await person("Otto Vorjahr")];
    await core.insertInto("season").values({ year: 2026, is_current: false }).onConflict((oc) => oc.column("year").doNothing()).execute();
    const assign = (person_id: number, team_id: number, is_primary = true, season = 2027) =>
      core.insertInto("team_assignment").values({ person_id, team_id, season, captain_status: 0, is_primary }).execute();
    for (const p of [anna, ben, gustav]) await assign(p, coreTeam);
    await assign(ben, ohneHp, false); // secondary team: ignored
    await assign(nora, ohneHp); // core team without a Helferpunkte team: listed, no team
    await assign(otto, coreTeam, true, 2026); // other season: not in the 2027 squad
    const base = { season: 2027, visible: true, cancelCutoffHours: 48, signupsCloseAt: null, mode: "collect" } as const;
    const opening = await saveEvent(core, { ...base, name: "Opening", points: 1 });
    const openingDay = await saveDay(core, { eventId: opening, day: "2027-04-04", need: null }, now);
    const cup = await saveEvent(core, { ...base, name: "Waidcup", points: 2 });
    const cupDay = await saveDay(core, { eventId: cup, day: "2027-07-17", need: null }, now);
    await saveDay(core, { eventId: cup, day: "2027-07-18", need: null }, now);
    const reg = async (personId: number, eventId: number, dayId: number, status: string) =>
      core.insertInto("registration").values({ person_id: personId, event_id: eventId, day_id: dayId, whole_day: true, status, verified: true, created_at: now, updated_at: now, waitlisted_at: status === "waitlisted" ? now : null }).execute();
    await reg(anna, opening, openingDay, "completed");
    await reg(anna, cup, cupDay, "completed");
    await reg(gast, cup, cupDay, "completed");
    await reg(weg, cup, cupDay, "cancelled");
    // Prognose: Ben ist für den Waidcup fest eingetragen (zählt), Gustav steht nur auf der Reserve (zählt nicht).
    await reg(ben, cup, cupDay, "registered");
    await reg(gustav, cup, cupDay, "waitlisted");
    const entwurf = await saveEvent(core, { ...base, visible: false, name: "Entwurf", points: 5 });
    await saveDay(core, { eventId: entwurf, day: "2027-09-01", need: null }, now);
    const vorjahr = await saveEvent(core, { ...base, season: 2026, visible: false, name: "Vorjahr", points: 1 });
    await reg(otto, vorjahr, await saveDay(core, { eventId: vorjahr, day: "2026-06-01", need: null }, now), "completed");
    return { coreTeam, anna, ben, gast, gustav, nora, opening, cup };
  } finally {
    await core.destroy();
  }
}

test("Auswertung zählt aus den Helferdaten (als tcw_helfer), öffentlich nur Summen und Captain", async () => {
  const { db, url, close } = await openHelferTestDb();
  try {
    const ids = await seedHelferdaten(url);
    await uebernimmTeams(db, [team(ids.coreTeam, "Damen Aktiv 2. Liga", [[ids.anna, "Anna Muster"], [ids.ben, "Ben Kader"]])]);
    await setzeEinstellung(db, "saison", "2027");
    const daten = await ladeDaten(db, new Date("2027-03-01T08:00:00Z"));
    const teamId = daten.teams[0]!.id;
    assert.deepEqual(daten.events.map((e) => [e.name, e.datum, e.punkte]), [["Opening", "4.4.", 1], ["Waidcup", "17./18.7.", 2]]);
    const von = (id: number) => daten.personen.find((p) => p.id === id);
    assert.deepEqual([von(ids.anna)?.teamId, von(ids.anna)?.eventIds.sort()], [teamId, [ids.opening, ids.cup].sort()]);
    assert.deepEqual([von(ids.ben)?.teamId, von(ids.ben)?.eventIds, von(ids.ben)?.geplantIds], [teamId, [], [ids.cup]], "Kader ohne Einsatz, fest angemeldet");
    assert.deepEqual(von(ids.gustav)?.geplantIds, [], "Reserve zählt nicht für die Prognose");
    assert.deepEqual([auswerten(daten).teams[0]!.punkte, auswerten(daten).teams[0]!.prognose], [3, 5]);
    assert.deepEqual((await ladeDaten(db, new Date("2027-07-19T08:00:00Z"))).personen.find((p) => p.id === ids.ben)?.geplantIds, [], "vorbei: keine Prognose mehr");
    assert.deepEqual([von(ids.gast)?.teamId, von(ids.gast)?.eventIds], [null, [ids.cup]], "Helfer ohne Hauptteam zählt für kein Team");
    assert.equal(von(ids.gustav)?.teamId, teamId, "Hauptteam zählt, egal ob Mitglied oder Gast (wie bisher)");
    assert.equal(von(ids.nora)?.teamId, null, "Team ohne Helferpunkte-Team: gelistet, für kein Team");
    assert.equal(daten.personen.length, 5, "abgesagte Anmeldung, Zweitteam und Vorjahr zählen nicht");
    assert.ok(daten.abgleich?.teams === 1, "Bericht des Abgleichs bleibt");

    const oeffentlich = await buildPublicApp(db);
    const antwort = await oeffentlich.inject({ url: "/api/auswertung" });
    assert.ok(antwort.headers["x-ratelimit-limit"], "öffentliche API ist rate-limitiert");
    const auswertung = antwort.json<HelferAuswertung>();
    assert.deepEqual([auswertung.teams[0]!.punkte, auswertung.teams[0]!.spieler, auswertung.teams[0]!.captain], [3, 3, "Anna Muster"]);
    assert.ok(!JSON.stringify(auswertung).includes("Entwurf"), "verborgener Anlass ohne Einsatz bleibt unsichtbar");
    const { captain: _, ...ohneCaptain } = auswertung.teams[0]!;
    const text = JSON.stringify({ ...auswertung, teams: [ohneCaptain] });
    for (const name of ["Muster", "Kader", "Gast", "Dritt"]) assert.ok(!text.includes(name), `öffentlich kein ${name}`);
    assert.equal((await oeffentlich.inject({ url: "/api/admin/daten" })).statusCode, 404);

    // Saison ohne Jahreszahl: keine Helferdaten, kein Fehler.
    await setzeEinstellung(db, "saison", "Test");
    assert.deepEqual([(await ladeDaten(db)).events, (await ladeDaten(db)).personen], [[], []]);
  } finally {
    await close();
  }
});

test("Admin ändert nur Saison, Regeln und Einzel; Anlässe und Einsätze nicht mehr", async () => {
  const { db, close } = await openHelferTestDb();
  try {
    await uebernimmTeams(db, [team(1, "Damen Aktiv 2. Liga", [[10, "Anna Muster"]])]);
    const admin = await buildAdminApp(db);
    const teamId = (await ladeDaten(db)).teams[0]!.id;
    const konfig = { saison: "2027", regeln: REGELN, teams: [{ id: teamId, einzel: 5 }] };
    const ok = await admin.inject({ method: "PUT", url: "/api/admin/konfiguration", payload: konfig });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.headers["cache-control"], "no-store");
    assert.equal((await admin.inject({ method: "GET", url: "/%61pi/admin/daten" })).headers["cache-control"], "no-store", "kodierter Pfad");
    assert.deepEqual([ok.json<HelferDaten>().saison, ok.json<HelferDaten>().teams[0]!.einzel], ["2027", 5]);
    const zuGross = await admin.inject({ method: "PUT", url: "/api/admin/konfiguration", payload: { ...konfig, teams: [{ id: 2 ** 31, einzel: 5 }] } });
    assert.equal(zuGross.statusCode, 400, "Team-ID ausserhalb von int4");
    // Fastify strips unknown fields: mitgeschickte Events ändern nichts.
    const mitEvents = await admin.inject({ method: "PUT", url: "/api/admin/konfiguration", payload: { ...konfig, events: [{ name: "X", datum: "1.1.", punkte: 9 }] } });
    assert.deepEqual([mitEvents.statusCode, mitEvents.json<HelferDaten>().events], [200, []]);
    for (const [method, url] of [["POST", "/api/admin/personen"], ["PUT", "/api/admin/personen/1"], ["DELETE", "/api/admin/personen/1"]] as const) {
      assert.equal((await admin.inject({ method, url, payload: {} })).statusCode, 404, `${method} ${url}`);
    }
  } finally {
    await close();
  }
});

test("openHelferDb: ohne DATABASE_URL kein Start (die SQLite-Datei ist nur noch Archiv)", () => {
  assert.throws(() => openHelferDb(""), /DATABASE_URL fehlt/);
});
