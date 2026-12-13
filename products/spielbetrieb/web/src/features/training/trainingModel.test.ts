import assert from "node:assert/strict";
import { test } from "node:test";
import { blocks, lanes, shortName } from "./trainingModel.js";

test("Trainingszeiten nur bei gleicher Belegung und ohne Lücke verbinden", () => {
  const full = ["A", "A", "B", "B"];
  const changed = ["A", "A", "B", "12h"];
  const day = blocks([
    { time: "18:00-18:30", courts: full },
    { time: "18:30-19:00", courts: [...full] },
    { time: "19:00 – 19:30", courts: changed },
    { time: "20:00-20:30", courts: changed },
  ]);
  assert.deepEqual(day, [
    { from: "18:00", to: "19:00", courts: full },
    { from: "19:00", to: "19:30", courts: changed },
    { from: "20:00", to: "20:30", courts: changed },
  ]);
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
  assert.equal(compact("Herren 55+ 2. Liga"), "H 55+ 2L");
  assert.equal(compact("Herren Aktiv NLC"), "H Akt NLC");
  assert.equal(compact("Freitagsdoppel"), "Freitagsdoppel");
});
