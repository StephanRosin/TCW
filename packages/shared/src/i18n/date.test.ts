import { test } from "node:test";
import assert from "node:assert/strict";
import { formatDay, formatDayMonth, formatGermanDayMonth } from "./date.js";

test("formatDay per locale, ISO and dotted input", () => {
  assert.equal(formatDay("2026-07-04", "de-CH"), "04.07.2026");
  assert.equal(formatDay("2026-07-04", "en-GB"), "04/07/2026");
  assert.equal(formatDay("04.07.2026", "en-GB"), "04/07/2026");
  assert.equal(formatDay("2026-07-04", "fr-CH"), "04.07.2026");
  assert.equal(formatDay("offen", "en-GB"), "offen");
});

test("formatDayMonth per locale", () => {
  assert.equal(formatDayMonth("2026-07-04", "de-CH"), "04.07.");
  assert.equal(formatDayMonth("2026-07-04", "en-GB"), "04/07");
  assert.equal(formatDayMonth("", "en-GB"), "");
});

test("formatGermanDayMonth: Swisstennis fixture dates", () => {
  assert.equal(formatGermanDayMonth("2 Mai", 2026, "de-CH"), "2. Mai");
  assert.equal(formatGermanDayMonth("13 Juni", 2026, "en-GB"), "13 June");
  assert.equal(formatGermanDayMonth("6 Juni", 2026, "fr-CH"), "6 juin");
  assert.equal(formatGermanDayMonth("2 Mai", 2026, "it-CH"), "2 maggio");
  assert.equal(formatGermanDayMonth("2026-05-02", 2026, "en-GB"), "2026-05-02");
});
