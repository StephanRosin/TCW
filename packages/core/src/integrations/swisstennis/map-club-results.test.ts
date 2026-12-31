import assert from "node:assert/strict";
import { test } from "node:test";
import { mapClubResults, mapClubTimes } from "./map-club-results.js";

const encounter = (more: object) => ({
  date: "2 Mai - 9:00", encounterId: 100, leagueName: "NLC Herren (Grp 1)", round: 1,
  homeTeam: { name: "Waidberg ZH" }, awayTeam: { name: "Musterwil" }, results: "2 : 7", ...more,
});

test("liest Datum, Uhrzeit und Resultat; 0:0 und fehlende Zeit heissen offen", () => {
  const { group, playoff } = mapClubResults({
    encounts: [encounter({}), encounter({ encounterId: 101, date: "12 März", results: "0 : 0" })],
    board: [encounter({ encounterId: 200, date: "" })],
  });
  assert.deepEqual(
    group.map(({ date, time, month, day, result }) => ({ date, time, month, day, result })),
    [
      { date: "2 Mai", time: "09:00", month: 4, day: 2, result: "2:7" },
      { date: "12 März", time: "", month: 2, day: 12, result: "" },
    ],
  );
  assert.deepEqual([playoff[0]!.month, playoff[0]!.day], [99, 99]);
});

test("Uhrzeiten je Begegnung, leere Saison (null) ohne Fehler, fremde Antwort laut", () => {
  assert.deepEqual([...mapClubTimes({ encounts: [encounter({}), encounter({ encounterId: 101, date: "3 Mai" })] })], [[100, "09:00"]]);
  assert.deepEqual(mapClubResults(null), { group: [], playoff: [] });
  assert.throws(() => mapClubResults({ error: "Wartung" }), /keine lesbare Antwort/);
});
