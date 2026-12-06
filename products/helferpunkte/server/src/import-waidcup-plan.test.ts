import assert from "node:assert/strict";
import { test } from "node:test";
import { ordnePlanZu, planNamen } from "./import-waidcup-plan.js";

const personen = [
  { id: 1, vorname: "Stephan", nachname: "Rosin" },
  { id: 2, vorname: "Stephan", nachname: "Willi" },
  { id: 3, vorname: "José", nachname: "Padilla Donoso" },
  { id: 4, vorname: "Anne-Kathrin", nachname: "Schulze" },
  { id: 5, vorname: "Anne", nachname: "Bütikofer" },
];

test("Plan-Namen: Initiale und Akzente lösen auf, Mehrdeutiges bleibt offen, Zuordnung geht vor", () => {
  const plan = { DAYS: [{ cells: { a: { lines: [{ names: "Stephan R.; Jose; ?" }, { names: "Anne; Decks" }] } } }] };
  assert.deepEqual(planNamen(plan), ["Anne", "Decks", "Jose", "Stephan R."]);
  assert.deepEqual(ordnePlanZu("Stephan R.", personen, {}), { art: "person", id: 1 });
  assert.deepEqual(ordnePlanZu("Jose", personen, {}), { art: "person", id: 3 });
  assert.deepEqual(ordnePlanZu("Anne", personen, {}), { art: "offen", kandidaten: ["Anne-Kathrin Schulze", "Anne Bütikofer"] });
  assert.deepEqual(ordnePlanZu("Anne", personen, { Anne: "Anne-Kathrin Schulze" }), { art: "person", id: 4 });
  assert.deepEqual(ordnePlanZu("Decks", personen, { Decks: "Martina Decker" }), { art: "neu", vorname: "Martina", nachname: "Decker" });
  assert.deepEqual(ordnePlanZu("Sofia", personen, { Sofia: null }), { art: "ignoriert" });
});
