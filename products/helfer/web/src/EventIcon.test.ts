import assert from "node:assert/strict";
import { test } from "node:test";
import { eventKind } from "./EventIcon.js";

test("event names map to their symbol, unknown ones to the tennis ball", () => {
  const cases: Array<[string, string]> = [
    ["Waidcup", "waidcup"], ["Waidcup Next-Gen", "waidcup"], ["Green Day 2", "green"], ["Opening", "opening"],
    ["Saisoneröffnung", "opening"], ["Closing", "closing"], ["Club-Fest", "fest"], ["Junioren-CM", "trophy"],
    ["Clubmeisterschaft", "trophy"], ["Interclub-Heimspiel", "ball"],
  ];
  for (const [name, kind] of cases) assert.equal(eventKind(name), kind, name);
});
