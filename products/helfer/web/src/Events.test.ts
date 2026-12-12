import assert from "node:assert/strict";
import { test } from "node:test";
import { linkedEvent, shiftAction } from "./Events.js";

const lea = { personId: 1, status: "registered" };
const tom = { personId: 2, status: "waitlisted" };
const stranger = { personId: 9, status: "registered" };

test("one of two device persons on the shift: badge for her, the button stays", () => {
  const a = shiftAction({ open: true, mine: [lea, stranger] }, new Set([1, 2]));
  assert.deepEqual(a.mine, [lea]);
  assert.equal(a.signUp, true);
  assert.equal(a.closed, false);
});

test("everyone on the device is in: badges only", () => {
  const a = shiftAction({ open: true, mine: [lea, tom] }, new Set([1, 2]));
  assert.equal(a.mine.length, 2);
  assert.equal(a.signUp, false);
});

test("unknown device: the button, no badge", () => {
  const a = shiftAction({ open: true, mine: [stranger] }, new Set());
  assert.deepEqual(a.mine, []);
  assert.equal(a.signUp, true);
});

test("closed shift: closed unless everyone is in", () => {
  assert.equal(shiftAction({ open: false, mine: [] }, new Set([1])).closed, true);
  assert.equal(shiftAction({ open: false, mine: [lea] }, new Set([1])).closed, false);
  assert.equal(shiftAction({ open: false, mine: [lea] }, new Set([1])).signUp, false);
});

test("start page link opens a known event, anything else the overview", () => {
  const events = [{ id: 19 }, { id: 26 }];
  assert.equal(linkedEvent("?anlass=26", events), 26);
  assert.equal(linkedEvent("?anlass=99", events), null);
  assert.equal(linkedEvent("?anlass=abc", events), null);
  assert.equal(linkedEvent("", events), null);
});
