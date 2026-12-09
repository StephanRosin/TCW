import { test } from "node:test";
import assert from "node:assert/strict";
import { ConflictError, runDatabaseWrite, ValidationError } from "./errors.js";

const pgError = (code: string): Error => Object.assign(new Error(`pg ${code}`), { code });

test("runDatabaseWrite: Constraint-Verletzung (23xxx) wird zum ConflictError", async () => {
  await assert.rejects(runDatabaseWrite(() => Promise.reject(pgError("23505"))), ConflictError);
  await assert.rejects(runDatabaseWrite(() => Promise.reject(pgError("23503"))), ConflictError);
});

test("runDatabaseWrite: andere Fehler gehen unveraendert weiter", async () => {
  const timeout = pgError("57014");
  await assert.rejects(runDatabaseWrite(() => Promise.reject(timeout)), (error) => error === timeout);
  const lost = Object.assign(new Error("Connection terminated"), { code: "ECONNRESET" });
  await assert.rejects(runDatabaseWrite(() => Promise.reject(lost)), (error) => error === lost);
  const invalid = new ValidationError("Name fehlt.");
  await assert.rejects(runDatabaseWrite(() => Promise.reject(invalid)), (error) => error === invalid);
});

test("runDatabaseWrite: Erfolg liefert den Wert", async () => {
  assert.equal(await runDatabaseWrite(() => Promise.resolve(7)), 7);
});
