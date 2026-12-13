import assert from "node:assert/strict";
import { test } from "node:test";
import { currentBandTime, tournamentClock } from "./schedule.js";

test("Spielplan und Kiosk verwenden Zürcher Sommer- und Winterzeit", () => {
  const now = new Date("2027-07-17T08:15:00Z");
  const times = ["09:00", "10:00", "11:00"];
  assert.deepEqual(tournamentClock(now), { day: "2027-07-17", time: "10:15" });
  assert.equal(currentBandTime(times, "2027-07-17", now), "10:00");
  assert.equal(currentBandTime(times, "2027-07-18", now), null);
  assert.equal(currentBandTime(times, "2027-01-17", new Date("2027-01-17T08:15:00Z")), "09:00");
});

test("Mitternacht in Zürich beendet die Markierung des Vortags", () => {
  const now = new Date("2027-07-17T22:00:00Z");
  assert.deepEqual(tournamentClock(now), { day: "2027-07-18", time: "00:00" });
  assert.equal(currentBandTime(["19:00"], "2027-07-17", now), null);
  assert.equal(currentBandTime(["09:00"], "2027-07-18", now), null);
});
