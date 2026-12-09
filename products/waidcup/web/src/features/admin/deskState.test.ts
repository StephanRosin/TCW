import assert from "node:assert/strict";
import { test } from "node:test";
import type { WaidcupDeskPerson, WaidcupDeskResponse } from "@tcw/shared";
import { applyPresent, applyStatus, restorePerson } from "./deskState.js";

const anna: WaidcupDeskPerson = {
  personKey: "anna",
  name: "Anna Muster",
  disciplines: ["DR3"],
  cost: 60,
  status: "open",
  present: false,
  playsToday: true,
  todayMatchTime: "10:00",
  todayMatchCourt: "Platz 2",
  firstMatchDate: "2026-07-24",
  firstMatchTime: "10:00",
};

const desk: WaidcupDeskResponse = {
  day: "2026-07-24",
  persons: [anna],
  totalOpen: 60,
  totalPaid: 0,
  totalCancelled: 0,
};

test("undo after 'bezahlt' restores open, not present and the totals", () => {
  const paid = applyStatus(desk, anna, "paid");
  assert.equal(paid.persons[0]!.present, true);
  assert.equal(paid.totalPaid, 60);
  assert.deepEqual(restorePerson(paid, anna), desk);
});

test("undo after 'anwesend' only clears the check-in", () => {
  const present = applyPresent(desk, "anna", true);
  assert.deepEqual(restorePerson(present, anna), desk);
});

test("undo for a person no longer in the list changes nothing", () => {
  assert.equal(restorePerson(desk, { ...anna, personKey: "ghost" }), desk);
});
