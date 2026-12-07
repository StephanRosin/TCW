import { test } from "node:test";
import assert from "node:assert/strict";
import { themeFromStored } from "./theme.js";

test("stored themes: new names kept, old names mapped, none = system setting", () => {
  assert.equal(themeFromStored("dunkel", false), "dunkel");
  assert.equal(themeFromStored("hell", true), "hell");
  for (const old of ["nacht", "night", "schiefer"]) assert.equal(themeFromStored(old, false), "dunkel");
  for (const old of ["club", "sand", "wald", "unbekannt"]) assert.equal(themeFromStored(old, true), "hell");
  assert.equal(themeFromStored(null, true), "dunkel");
  assert.equal(themeFromStored(null, false), "hell");
});
