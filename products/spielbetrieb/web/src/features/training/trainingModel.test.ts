import assert from "node:assert/strict";
import { test } from "node:test";
import { lanes, shortName, trainingGrid } from "./trainingModel.js";

test("Freitagsdoppel bleibt auf vier Zeitzeilen und zwei einstündige Blöcke verteilt", () => {
  const courts = ["Freitagsdoppel", "Freitagsdoppel", null, null];
  const times = ["18:00-18:30", "18:30-19:00", "19:00 – 19:30", "19:30-20:00"];
  const grid = trainingGrid(times.map((time) => ({ time, courts })));
  assert.deepEqual(grid.map((row) => row.from), ["18:00", "18:30", "19:00", "19:30"]);
  assert.deepEqual(grid.map((row) => row.cells.length), [2, 0, 2, 0]);
  assert.deepEqual(grid[0]!.cells[0], { first: 1, count: 2, name: "Freitagsdoppel", rowSpan: 2, end: "19:00" });
  assert.equal(grid[2]!.cells[0]!.end, "20:00");
  assert.deepEqual(trainingGrid([{ time: "18:00-20:00", courts }]), grid);
});

test("Mittwoch bleibt die linke Hälfte verbunden, während rechts das Team wechselt", () => {
  const grid = trainingGrid([
    { time: "19:00-20:00", courts: ["A", "A", null, null] },
    { time: "19:00-19:30", courts: [null, null, "B", "B"] },
    { time: "19:30-20:00", courts: [null, null, "C", "C"] },
  ]);
  assert.deepEqual(grid[0]!.cells.map((cell) => cell.rowSpan), [2, 1]);
  assert.deepEqual(grid[1]!.cells, [{ first: 3, count: 2, name: "C", rowSpan: 1, end: "20:00" }]);
});

test("Weder Platzwechsel noch Zeitlücken verbinden", () => {
  const grid = trainingGrid([
    { time: "18:00-18:30", courts: ["A", "A", "B", "B"] },
    { time: "18:30-19:00", courts: ["A", "A", "B", "12h"] },
    { time: "19:30-20:00", courts: ["A", "A", "B", "12h"] },
  ]);
  assert.deepEqual(grid.map((row) => row.cells.length), [2, 2, 3]);
  assert.equal(grid[0]!.cells[1]!.end, "18:30");
  assert.deepEqual(trainingGrid([]), []);
});

test("Nur benachbarte Plätze mit demselben Eintrag zusammenfassen", () => {
  assert.deepEqual(lanes(["12h", "12h", null, "12h"]), [
    { first: 1, count: 2, name: "12h" },
    { first: 3, count: 1, name: null },
    { first: 4, count: 1, name: "12h" },
  ]);
});

test("Kurznamen lassen Altersklasse, Liga und freie Texte erkennbar", () => {
  const terms: Record<string, string> = { "gender.women": "Damen", "gender.men": "Herren", "leagues.nlc": "NLC" };
  const compact = (name: string) => shortName(name, "de", (key) => terms[key] ?? key);
  assert.equal(compact("Damen Aktiv 1. Liga"), "D Akt 1L");
  assert.equal(compact("Herren Aktiv 1. Liga (SF)"), "H Akt 1L (SF)");
  assert.equal(compact("Herren 55+ 2. Liga"), "H 55+ 2L");
  assert.equal(compact("Herren Aktiv NLC"), "H Akt NLC");
  assert.equal(compact("Freitagsdoppel"), "Freitagsdoppel");
});
