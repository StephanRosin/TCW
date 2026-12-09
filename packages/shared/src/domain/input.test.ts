import { test } from "node:test";
import assert from "node:assert/strict";
import { isBoundedText, queryText } from "./input.js";

test("queryText: fehlender Parameter ist leer, Text bleibt Text", () => {
  assert.equal(queryText(undefined), "");
  assert.equal(queryText("2026"), "2026");
});

test("queryText: Liste und NUL sind ungueltig", () => {
  assert.equal(queryText(["2026", "2027"]), null);
  assert.equal(queryText("a\0b"), null);
  assert.equal(queryText(42), null);
});

test("isBoundedText: leer, zu lang, NUL und Nicht-Text sind ungueltig", () => {
  assert.equal(isBoundedText("name:rosin stephan", 200), true);
  assert.equal(isBoundedText("", 200), false);
  assert.equal(isBoundedText("x".repeat(201), 200), false);
  assert.equal(isBoundedText("a\0b", 200), false);
  assert.equal(isBoundedText(["a"], 200), false);
});
