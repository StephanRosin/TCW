import { test } from "node:test";
import assert from "node:assert/strict";
import { formatDay, formatDayMonth } from "./date.js";

test("formatDay per locale, ISO and dotted input", () => {
  assert.equal(formatDay("2026-07-04", "de-CH"), "4.7.2026");
  assert.equal(formatDay("2026-07-04", "en-GB"), "04/07/2026");
  assert.equal(formatDay("04.07.2026", "en-GB"), "04/07/2026");
  assert.equal(formatDay("2026-07-04", "fr-CH"), "04.07.2026");
  assert.equal(formatDay("offen", "en-GB"), "offen");
});

test("formatDayMonth per locale", () => {
  assert.equal(formatDayMonth("2026-07-04", "de-CH"), "4.7.");
  assert.equal(formatDayMonth("2026-07-04", "en-GB"), "04/07");
  assert.equal(formatDayMonth("", "en-GB"), "");
});
