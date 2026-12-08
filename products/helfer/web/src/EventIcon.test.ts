import assert from "node:assert/strict";
import { test } from "node:test";
import { eventKind } from "./EventIcon.js";

test("event names map to their symbol, unknown ones to the tennis ball", () => {
  const cases: Array<[string, string]> = [
    ["Waidcup", "waidcup"], ["Waidcup Next-Gen", "nextgen"], ["Waidcup NextGen", "nextgen"], ["Green Day 2", "green"], ["Opening", "opening"],
    ["Saisoneröffnung", "opening"], ["Closing", "closing"], ["Club-Fest", "fest"], ["Junioren-CM", "trophy"],
    ["Clubmeisterschaft", "trophy"], ["Interclub-Heimspiel", "ball"], ["Green-Day 4", "green"], ["Sommerfest", "fest"],
    // no false positives, and the first matching kind wins
    ["Plätze winterfest machen", "ball"], ["Platzbefestigung", "ball"], ["Waidcup-Fest", "waidcup"], ["Next-Gen Turnier", "nextgen"],
  ];
  for (const [name, kind] of cases) assert.equal(eventKind(name), kind, name);
});
