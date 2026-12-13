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

test("mobile drag: deliberate slow swipe, short flick and vertical scroll stay distinct", () => {
  assert.equal(swipeTarget(views, "start", -180, 15, 1050, 390), "teams");
  assert.equal(swipeTarget(views, "start", -60, 8, 200, 390), "teams");
  assert.equal(swipeTarget(views, "teams", 60, 8, 1100, 390), null);
  assert.equal(swipeTarget(views, "start", -120, 200, 200, 390), null);
  assert.equal(swipeTarget(views, "start", -32, 2, 140, 320), null);
});
