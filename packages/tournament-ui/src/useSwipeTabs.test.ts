import assert from "node:assert/strict";
import { test } from "node:test";
import { swipeTarget } from "./useSwipeTabs.js";

const views = ["start", "teams", "results", "ticker"] as const;

test("swipe left goes to the next tab, right to the previous", () => {
  assert.equal(swipeTarget(views, "teams", -120, 10, 300), "results");
  assert.equal(swipeTarget(views, "teams", 120, 10, 300), "start");
});

test("no tab beyond the ends", () => {
  assert.equal(swipeTarget(views, "start", 120, 0, 300), null);
  assert.equal(swipeTarget(views, "ticker", -120, 0, 300), null);
});

test("short, slow, diagonal swipes and unknown views do nothing", () => {
  assert.equal(swipeTarget(views, "teams", -40, 0, 300), null);
  assert.equal(swipeTarget(views, "teams", -120, 0, 1200), null);
  assert.equal(swipeTarget(views, "teams", -120, 80, 300), null);
  assert.equal(swipeTarget(["a", "b"], "c" as "a", -120, 0, 300), null);
});
