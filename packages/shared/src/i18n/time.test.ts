import { test } from "node:test";
import assert from "node:assert/strict";
import { formatTimeBand, formatTimeRange } from "./time.js";

test("formatTimeBand per language", () => {
  assert.equal(formatTimeBand("18:00", "de"), "18:00 Uhr");
  assert.equal(formatTimeBand("09:30", "en"), "9:30 AM");
  assert.equal(formatTimeBand("12:00", "en"), "12:00 PM");
  assert.equal(formatTimeBand("00:15", "en"), "12:15 AM");
  assert.equal(formatTimeBand("9:05", "fr"), "09h05");
  assert.equal(formatTimeBand("18:00", "it"), "ore 18:00");
  assert.equal(formatTimeBand("offen", "en"), "offen");
});

test("formatTimeRange per language", () => {
  assert.equal(formatTimeRange("18:00", "20:00", "de"), "18:00–20:00");
  assert.equal(formatTimeRange("18:00", "20:00", "en"), "6:00–8:00 PM");
  assert.equal(formatTimeRange("11:00", "13:00", "en"), "11:00 AM–1:00 PM");
  assert.equal(formatTimeRange("18:00", "20:00", "fr"), "18h00–20h00");
  assert.equal(formatTimeRange("18:00", "20:00", "it"), "ore 18:00–20:00");
});
