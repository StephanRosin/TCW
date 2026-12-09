import assert from "node:assert/strict";
import { test } from "node:test";
import { auswerten, einzelFuerTeam, prognosePunkte, STANDARD_REGELN, teamZiel, zielBeteiligte, type HelferDaten } from "./helfer.js";

test("Teamziel wächst mit den Einzeln und rundet auf halbe Punkte auf", () => {
  assert.equal(teamZiel(4, STANDARD_REGELN), 10);
  assert.equal(teamZiel(5, STANDARD_REGELN), 12.5);
  assert.equal(teamZiel(6, STANDARD_REGELN), 15);
  assert.equal(teamZiel(3, { ...STANDARD_REGELN, basisZiel: 9 }), 7);
});

test("Beteiligungsziel rundet auf (Werte aus Check 2026)", () => {
  assert.equal(zielBeteiligte(10, STANDARD_REGELN), 7);
  assert.equal(zielBeteiligte(13, STANDARD_REGELN), 10);
  assert.equal(zielBeteiligte(7, STANDARD_REGELN), 5);
});

test("Einzelzahl aus Geschlecht und Alterskategorie", () => {
  assert.equal(einzelFuerTeam("Damen", "30+"), 4);
  assert.equal(einzelFuerTeam("Herren", "45+"), 5);
  assert.equal(einzelFuerTeam("Herren", "55+"), 5);
  assert.equal(einzelFuerTeam("Herren", "35+"), 6);
  assert.equal(einzelFuerTeam("Herren", "Aktiv"), 6);
  assert.throws(() => einzelFuerTeam("Mixed", "Aktiv"), /Mixed/);
});

test("Auswertung zählt Punkte pro Person und Event einmal, Nicht-IC gar nicht", () => {
  const daten: HelferDaten = {
    saison: "2026",
    regeln: STANDARD_REGELN,
    events: [
      { id: 1, name: "Opening", datum: "", punkte: 1 },
      { id: 2, name: "Waidcup", datum: "", punkte: 2 },
    ],
    teams: [
      { id: 10, name: "2L Damen", einzel: 4, captain: null },
      { id: 20, name: "1L Herren", einzel: 6, captain: null },
    ],
    personen: [
      { id: 1, nachname: "A", vorname: "a", teamId: 10, eventIds: [1, 2, 2], spielerId: null, teamVerloren: false },
      { id: 2, nachname: "B", vorname: "b", teamId: 10, eventIds: [], spielerId: null, teamVerloren: false },
      { id: 3, nachname: "C", vorname: "c", teamId: 20, eventIds: [2], spielerId: null, teamVerloren: false },
      { id: 4, nachname: "D", vorname: "d", teamId: null, eventIds: [1, 2], spielerId: null, teamVerloren: false },
    ],
    abgleich: null,
  };
  const [damen, herren] = auswerten(daten).teams;
  assert.ok(damen && herren, "zwei Teams ausgewertet");
  assert.deepEqual(
    { name: damen.name, punkte: damen.punkte, ziel: damen.ziel, spieler: damen.spieler, beteiligte: damen.beteiligte },
    { name: "2L Damen", punkte: 3, ziel: 10, spieler: 2, beteiligte: 1 },
  );
  assert.equal(damen.anteil, 0.3);
  assert.equal(herren.punkte, 2);
  assert.equal(herren.ziel, 15);
  assert.equal(herren.prognose, 2, "ohne geplante Einsätze gleich den Punkten");
});

test("Prognose: erledigt plus geplant, jedes Event einmal pro Person", () => {
  const punkte = new Map([[1, 1], [2, 2], [3, 1.5]]);
  assert.equal(prognosePunkte(punkte, [1]), 1, "ohne Anmeldungen gleich den Punkten");
  assert.equal(prognosePunkte(punkte, [1], [2, 3]), 4.5);
  assert.equal(prognosePunkte(punkte, [], [2, 2]), 2, "zwei Waidcup-Schichten zählen einmal");
  assert.equal(prognosePunkte(punkte, [2], [2]), 2, "schon erledigt: nicht doppelt");
});

test("Prognose im Team: Nicht-IC zählt nicht, das Ranking bleibt nach erledigten Punkten", () => {
  const person = (id: number, teamId: number | null, eventIds: number[], geplantIds: number[]) =>
    ({ id, nachname: "", vorname: "", teamId, eventIds, geplantIds, spielerId: null, teamVerloren: false });
  const daten: HelferDaten = {
    saison: "2027",
    regeln: STANDARD_REGELN,
    events: [{ id: 1, name: "Opening", datum: "", punkte: 1 }, { id: 2, name: "Waidcup", datum: "", punkte: 2 }],
    teams: [{ id: 10, name: "A", einzel: 4, captain: null }, { id: 20, name: "B", einzel: 4, captain: null }],
    personen: [person(1, 10, [1], [2]), person(2, 20, [1, 2], []), person(3, null, [], [1, 2])],
    abgleich: null,
  };
  assert.deepEqual(auswerten(daten).teams.map((t) => [t.name, t.punkte, t.prognose]), [["B", 3, 3], ["A", 1, 3]]);
});
