import assert from "node:assert/strict";
import { test } from "node:test";
import { mapEncountDetail } from "./map-encount.js";

// Aufbau wie encounter-results/tableau-results am 31.12.2026, Namen erfunden.
function detailOf(singles: unknown[], more: object = {}) {
  return mapEncountDetail(
    {
      title: "NLC Herren,\n      Gruppe 1, Runde 1,\n      Waidberg ZH - Musterwil,\n      2:7",
      subtitle: "02. Mai 2026",
      homeTeam: { name: "Waidberg ZH", clubNumber: 1298, points: 2 },
      awayTeam: { name: "Musterwil", clubNumber: 9999, points: 7 },
      singles,
      doubles: [],
      groupId: 1,
      ...more,
    },
    100,
    "2026",
    "encount",
  );
}

function match(home: string[], away: string[], results: string[], wo: { home?: number; away?: number } = {}) {
  return {
    position: 3,
    players: {
      home: { members: home.map((name) => ({ name })), wo: wo.home ?? 0 },
      away: { members: away.map((name) => ({ name })), wo: wo.away ?? 0 },
    },
    results,
  };
}

test("Kopfdaten: Liga, Gruppe, Datum, Resultat und öffentlicher Link", () => {
  const detail = detailOf([]);
  assert.equal(detail.liga, "NLC Herren");
  assert.equal(detail.group, "1");
  assert.equal(detail.date, "2.5.2026");
  assert.equal(detail.totalResult, "2:7");
  assert.equal(detail.homeClubNb, 1298);
  assert.equal(detail.swisstennisUrl, "https://www.mytennis.ch/de/interclub/begegnungsergebnisse?encounterId=100&year=2026");
});

test("Auf-/Abstiegsspiel trägt keine Gruppe, abgekürzte Monate werden gelesen", () => {
  const detail = detailOf([], { groupId: -1, subtitle: "30. Aug. 2026" });
  assert.equal(detail.group, "");
  assert.equal(detail.date, "30.8.2026");
});

test("Reguläre Partie: Sieger aus den Sätzen, Klassierung in Klammern, nationale Position weg", () => {
  const single = detailOf([match(["Von Muster Anna Lea N4 (145)"], ["Beispiel Bea R1 (231)"], ["4:6", "6:1", "5:7"])]).singles[0]!;
  assert.deepEqual(single.homeNames, ["Von Muster Anna Lea (N4)"]);
  assert.deepEqual(single.awayNames, ["Beispiel Bea (R1)"]);
  assert.equal(single.position, "3");
  assert.equal(single.score, "4:6 6:1 5:7");
  assert.equal(single.homeWon, false);
  assert.equal(single.walkover, false);
});

test("Name ohne Klassierung bleibt unverändert", () => {
  const single = detailOf([match(["Muster Max"], ["Beispiel Ben R9"], ["6:0", "6:0", ""])]).singles[0]!;
  assert.deepEqual(single.homeNames, ["Muster Max"]);
  assert.deepEqual(single.awayNames, ["Beispiel Ben (R9)"]);
});

test("Aufgabe mit Teilergebnis: wo=1 ist der Sieger, der Satzstand bleibt sichtbar", () => {
  const single = detailOf([match(["Muster Max R3 (1)"], ["Beispiel Ben R3 (2)"], ["3:6", "6:3", ""], { home: 1 })]).singles[0]!;
  assert.equal(single.score, "3:6 6:3 w.o.");
  assert.equal(single.walkover, true);
  assert.equal(single.homeWon, true);
});

test("Reiner Walkover ohne Spieler und Sätze zeigt nur 'w.o.' und den Sieger", () => {
  const single = detailOf([match([], [], ["", "", ""], { away: 1 })]).singles[0]!;
  assert.equal(single.score, "w.o.");
  assert.equal(single.homeWon, false);
  assert.deepEqual(single.homeNames, []);
});

test("Noch nicht gespielt: kein Sieger, kein Resultat", () => {
  const single = detailOf([match(["Muster Max"], ["Beispiel Ben"], ["", "", ""])]).singles[0]!;
  assert.equal(single.score, "–");
  assert.equal(single.homeWon, null);
});
