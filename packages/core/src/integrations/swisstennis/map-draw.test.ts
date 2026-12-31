import assert from "node:assert/strict";
import { test } from "node:test";
import { mapDrawResults } from "./map-draw.js";

const team = (label: string, id = 1) => ({ label, searchParams: id ? `TeamId=${id}&Lang=D` : "", linkPath: "team-results" });

test("Tableau: Sieger mit Resultat eine Zeile tiefer, Linien zwischen den beiden Zulieferern", () => {
  const { rows, cols, grid } = mapDrawResults({
    results: [
      { position: { column: 1, row: 1 }, team: team("*Musterwil") },
      { position: { column: 1, row: 3 }, team: team("Waidberg ZH", 2) },
      {
        position: { column: 2, row: 2 },
        team: team("Waidberg ZH", 2),
        score: { label: "5 : 1", searchParams: "EncountId=44954&Lang=D", linkPath: "tableau-results" },
      },
    ],
  });
  assert.deepEqual([rows, cols], [3, 2]);
  assert.equal(grid[0]![0]!.text, "Musterwil");
  assert.equal(grid[0]![0]!.isHome, true);
  assert.equal(grid[1]![1]!.isOwn, true);
  assert.equal(grid[2]![1]!.text, "5 : 1");
  assert.equal(grid[2]![1]!.encountId, 44954);
  assert.equal(grid[2]![1]!.resultType, "tableau");
  assert.deepEqual(grid.map((row) => row[0]?.borderRight ?? false), [false, true, true]);
});

test("Noch offener Platz ist als ausstehend markiert, leeres Tableau ergibt kein Gitter", () => {
  const { grid } = mapDrawResults({ results: [{ position: { column: 1, row: 1 }, team: team("1. Gruppe 3", 0) }] });
  assert.equal(grid[0]![0]!.isPending, true);
  assert.deepEqual(mapDrawResults(null), { rows: 0, cols: 0, grid: [] });
});
