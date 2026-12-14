import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import type { InterclubCalendar, MatchesResponse } from "@tcw/shared";
import { showCalendarFirst, teamPhases, upcomingRounds } from "./calendar.js";
import { viewFromHash } from "../../app/navigation.js";

test("TCW-Gruppenspiele bleiben bis und mit Sonntag sichtbar, Ersatzdaten sind keine Runden", async () => {
  const file = new URL("../../../../../../data/seeds/interclub-2027.json", import.meta.url);
  const calendar: InterclubCalendar = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual(upcomingRounds(calendar, "2027-05-02").map((date) => date.number), [1, 2, 3]);
  assert.deepEqual(upcomingRounds(calendar, "2027-05-03").map((date) => date.number), [2, 3]);
  assert.deepEqual(upcomingRounds(calendar, "2027-05-24"), []);
});

test("Mit den ersten Paarungen der neuen Saison wechselt die Standardansicht", () => {
  const data = { calendar: { year: 2027 }, year: "2026", matches: [{}] } as MatchesResponse;
  assert.equal(showCalendarFirst(data), true);
  assert.equal(showCalendarFirst({ ...data, year: "2027" }), false);
  assert.equal(showCalendarFirst({ ...data, calendar: undefined }), false);
});

test("Teamkalender: Ligaausnahmen, Aufstieg und Ersatzdaten der Saison 2027", async () => {
  const file = new URL("../../../../../../data/seeds/interclub-2027.json", import.meta.url);
  const calendar: InterclubCalendar = JSON.parse(await readFile(file, "utf8"));
  const plan = (gender: "Damen" | "Herren", category: string, liga: string) =>
    teamPhases(calendar, { gender, category, liga });
  assert.equal(plan("Damen", "Aktiv", "2. Liga")?.[0]?.dates.length, 5);
  assert.equal(plan("Damen", "30+", "3. Liga")?.[0]?.dates.length, 5);
  assert.equal(plan("Herren", "Aktiv", "2. Liga")?.[0]?.dates.length, 3);
  assert.equal(plan("Herren", "35+", "2. Liga")?.[2]?.dates[1]?.note, "secondBoth");
  assert.equal(plan("Herren", "55+", "2. Liga")?.[2]?.dates[1]?.note, "secondUp");
  assert.equal(plan("Herren", "Aktiv", "1. Liga")?.[2]?.dates.at(-1)?.number, 6);
  assert.equal(plan("Herren", "35+", "NLC")?.[3]?.dates.at(-1)?.number, 8);
  assert.equal(plan("Damen", "30+", "NLC")?.[2]?.dates.length, 3);
  assert.equal(plan("Damen", "Aktiv", "NLC")?.[2]?.dates.at(-1)?.number, 7);
  assert.equal(plan("Damen", "Aktiv", "unbekannt"), undefined);
  assert.equal(calendar.leagues[0]?.phases[2]?.dates[1]?.note, "second");
});

test("Spieltermine sind direkt pro Team verlinkbar", () => {
  for (const suffix of ["teams", "team-7", "team-8", "fixtures", "leagues"]) {
    assert.equal(viewFromHash(`#matches/${suffix}`), "matches");
  }
  assert.equal(viewFromHash("#matches/team-"), "start");
});
