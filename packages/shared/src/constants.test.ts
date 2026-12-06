import assert from "node:assert/strict";
import { test } from "node:test";
import { resultsYears } from "./constants.js";

test("resultsYears: neuestes Jahr zuerst, wächst zum Jahreswechsel bis zurück 2021", () => {
  assert.deepEqual(resultsYears(new Date(2026, 11, 6)), ["2026", "2025", "2024", "2023", "2022", "2021"]);
  assert.equal(resultsYears(new Date(2027, 0, 1))[0], "2027");
});
