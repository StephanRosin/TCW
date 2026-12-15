import test from "node:test";
import assert from "node:assert/strict";
import { customise, defaultProfile, envelope, flight, frames, pointsHL } from "./model.js";
import { validate } from "./validate.js";
import { viewFromHash } from "../../app/navigation.js";
test("guide data and routes", () => {
  validate();
  assert.equal(viewFromHash("#guide/strings"), "guide");
  assert.equal(viewFromHash("#guide/no"), "start");
});
test("point masses use the 10 cm reference and split side mass", () => {
  const f = frames[0]!;
  assert.equal(customise(f, [0, 10, 0, 0]).sw, f.sw);
  assert.equal(customise(f, [5, 0, 0, 0]).sw, f.sw + 0.5);
  const side = customise(f, [0, 0, 10, 0]);
  assert.ok(Math.abs(side.tw! - f.tw! - 1.44) < 1e-8);
  assert.ok(side.sw < customise(f, [0, 0, 0, 10]).sw);
  assert.equal(pointsHL(686, 343), 0);
});
test("finder keeps L models and separates unknowns", () => {
  const result = envelope(defaultProfile);
  assert.ok(result.matches.some((r) => r.model.startsWith("EZONE 100L")));
  assert.ok(result.partial.every((r) => r.sw === null || r.ra === null || r.balance === null));
  assert.ok(envelope({ ...defaultProfile, arm: true }).matches.every((r) => r.ra !== null && r.ra <= 64));
});
test("topspin brings the model ball down sooner", () => {
  assert.ok(flight(10, 100, 0).distance > flight(10, 100, 2500).distance);
  assert.ok(Math.abs(flight(7, 95, 1800).path.at(-1)!.y) < 1e-8);
});
test("all variants are distinct and lab metrics are internally consistent", () => {
  for (const frame of frames) {
    assert.ok(frame.weight > frame.unstrung);
    assert.ok(frame.balance < frame.length);
    assert.ok(frame.sw > (frame.weight / 1000) * ((frame.balance - 100) / 10) ** 2);
  }
  assert.equal(new Set(frames.map((r) => r.brand + " " + r.model)).size, frames.length);
});
