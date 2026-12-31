import assert from "node:assert/strict";
import { test } from "node:test";
import { mapTeamResults } from "./map-team-results.js";

const RANKING = ["Musterwil", "Beispielen", "Testikon"].map((teamName, index) => ({ rank: index + 1, teamName, points: 20 - index, sets: "45 - 16" }));

/** Waidberg auf `rank`, eine gespielte und eine wählbare zweite Begegnung; Aufbau wie team-results am 31.12.2026. */
function payload(rank: number, { liga = "NLC Herren", secondScore = [6, 3], tableau = [] as unknown[] } = {}) {
  const ranking = [...RANKING];
  ranking.splice(rank - 1, 0, { rank, teamName: "Waidberg ZH", points: 9, sets: "23 - 37" });
  return {
    leagueId: "3",
    group: 1,
    subtitle: { de: liga },
    results: [
      { round: "1", date: "02.05", homeTeamName: "Waidberg ZH", visitTeamName: "Musterwil", homeTeamScore: 2, visitTeamScore: 7, encounterId: 100 },
      { round: "1", date: "03.05", homeTeamName: "Beispielen", visitTeamName: "Testikon", homeTeamScore: secondScore[0], visitTeamScore: secondScore[1], encounterId: 101 },
    ],
    ranking: ranking.map((row, index) => ({ ...row, rank: index + 1 })),
    tableau: { results: tableau },
  };
}

test("Gruppenspiele, Uhrzeit nur wo bekannt, Rangliste mit eigenem Team", () => {
  const result = mapTeamResults(payload(4), { times: new Map([[100, "09:00"]]) });
  assert.equal(result.liga, "NLC Herren");
  assert.equal(result.group, "1");
  assert.deepEqual(result.matches.map((m) => m.date), ["02.05 · 9:00", "03.05"]);
  assert.equal(result.matches[0]!.result, "2:7");
  assert.equal(result.matches[0]!.homeIsOwn, true);
  assert.deepEqual(result.standings.map((row) => row.isOwn), [false, false, false, true]);
  assert.equal(result.standings[0]!.sets, "45-16");
});

test("Auf-/Abstiegsrunde: Rang 1–2 Aufstieg, Rang 3–4 Abstieg, 3. Liga und Team-Challenge keine", () => {
  assert.deepEqual(mapTeamResults(payload(1)).bracket, { ligueId: 3, promotion: 1, type: "promotion" });
  assert.deepEqual(mapTeamResults(payload(3)).bracket, { ligueId: 3, promotion: 0, type: "relegation" });
  assert.equal(mapTeamResults(payload(1, { liga: "3L Herren" })).bracket, null);
  assert.equal(mapTeamResults(payload(1), { brackets: false }).bracket, null);
});

test("0:0 heisst nicht gespielt und hält die Auf-/Abstiegsrunde zurück, bis das Tableau steht", () => {
  const open = mapTeamResults(payload(1, { secondScore: [0, 0] }));
  assert.equal(open.matches[1]!.validated, false);
  assert.equal(open.matches[1]!.result, "");
  assert.equal(open.bracket, null);
  assert.notEqual(mapTeamResults(payload(1, { secondScore: [0, 0], tableau: [{}] })).bracket, null);
});
