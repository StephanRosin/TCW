import assert from "node:assert/strict";
import { test } from "node:test";
import { noteFor, personAfterLookup } from "./SignUp.js";

const lea = { id: 1, label: "Lea Test" };
const max = { id: 2, label: "Max Test" };
const nora = { id: 3, label: "Nora Test" };

test("a remark only shows for the person it was typed for", () => {
  const draft = { owner: "person:2", text: "Notiz nur für Max", open: true };
  assert.equal(noteFor(draft, "person:2").text, "Notiz nur für Max");
  assert.deepEqual(noteFor(draft, "person:1"), { owner: "person:1", text: "", open: false });
  assert.equal(noteFor(draft, "person:3").text, "");
  assert.equal(noteFor(draft, "guest:a@example.org").text, "");
});

test("the same address again keeps the chosen person, so the remark stays with them", () => {
  assert.equal(personAfterLookup("2", [lea, max]), "2");
});

test("another address picks its own first person, never the old one", () => {
  assert.equal(personAfterLookup("2", [nora]), "3");
  assert.equal(personAfterLookup("", [lea, max], new Set([1])), "2");
  assert.equal(personAfterLookup("", [lea], new Set([1])), "1");
  assert.equal(personAfterLookup("2", []), "");
});

// The review's path: Max with a remark → back → other address with Nora → the remark is not sent for Nora.
test("the review's path sends no remark for Nora", () => {
  const draft = { owner: "person:2", text: "Notiz nur für Max", open: true };
  const selected = personAfterLookup("2", [nora]);
  assert.equal(noteFor(draft, `person:${selected}`).text, "");
});
