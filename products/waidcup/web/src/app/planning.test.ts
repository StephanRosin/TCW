import assert from "node:assert/strict";
import { test } from "node:test";
import { NAV_ITEMS, viewFromHash } from "./navigation.js";
import { filterNavForViewport } from "./navFilter.js";

test("Die Planung 2027 ist per Direktlink und auf beiden Bildschirmgrössen erreichbar", () => {
  const view = viewFromHash("#planung-2027");
  assert.equal(view, "planung-2027");
  for (const mobile of [true, false]) {
    assert.ok(filterNavForViewport(NAV_ITEMS, mobile).some((item) => item.view === view));
  }
});
