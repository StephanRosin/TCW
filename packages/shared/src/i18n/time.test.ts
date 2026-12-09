import { test } from "node:test";
import assert from "node:assert/strict";
import { formatClock, formatTimeBand, formatTimeRange, formatTimeSpan } from "./time.js";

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

test("formatClock without Uhr/ore", () => {
  assert.equal(formatClock("18:00", "de"), "18:00");
  assert.equal(formatClock("18:00", "en"), "6:00 PM");
  assert.equal(formatClock("18:00", "fr"), "18h00");
  assert.equal(formatClock("18:00", "it"), "18:00");
  assert.equal(formatClock("", "en"), "");
});

test("formatTimeSpan with hyphen or en dash", () => {
  assert.equal(formatTimeSpan("18:30-19:00", "en"), "6:30–7:00 PM");
  assert.equal(formatTimeSpan("08:30–09:30", "fr"), "08h30–09h30");
  assert.equal(formatTimeSpan("18:00–19:00", "de"), "18:00–19:00");
  assert.equal(formatTimeSpan("ganztags", "it"), "ganztags");
});
