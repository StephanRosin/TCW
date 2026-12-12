import assert from "node:assert/strict";
import { test } from "node:test";
import { openTestDb } from "../../db/test-db.js";
import { ConflictError, ValidationError } from "./errors.js";
import { listTrainingSlots, saveTrainingGrid, trainingGridVersion } from "./training-admin.js";

const slot = (court: number, from = "18:00", to = "19:00", label = "Tennisschule") =>
  ({ day: "Montag", time_from: from, time_to: to, court_number: court, team_id: null, label_override: label });
const item = (court: number, from = "18:00", to = "19:00", label = "12h") =>
  ({ day: "Montag", time_from: from, time_to: to, court_number: court, label_override: label });

async function withDb(run: (db: Awaited<ReturnType<typeof openTestDb>>["db"]) => Promise<void>): Promise<void> {
  const { db, close } = await openTestDb();
  try {
    await run(db);
  } finally {
    await close();
  }
}

test("saveTrainingGrid: Plätze 5 und 6 bleiben, ersetzt wird nur der Editorbereich", async () => {
  await withDb(async (db) => {
    await db.insertInto("training_slots").values([slot(5), slot(6), slot(2)]).execute();
    await saveTrainingGrid(db, [item(1)], await trainingGridVersion(db));
    const courts = (await listTrainingSlots(db)).map((s) => s.courtNumber).sort();
    assert.deepEqual(courts, [1, 5, 6]);
  });
});

test("saveTrainingGrid: unverändert laden und speichern erhält alles", async () => {
  await withDb(async (db) => {
    await db.insertInto("training_slots").values([slot(1, "18:00", "19:30", "12h"), slot(3, "20:00", "22:00", "JIC 1"), slot(6)]).execute();
    const before = await listTrainingSlots(db);
    const items = before.filter((s) => s.courtNumber <= 4).map((s) => item(s.courtNumber, s.timeFrom, s.timeTo, s.labelOverride));
    await saveTrainingGrid(db, items, await trainingGridVersion(db));
    const strip = (list: typeof before) => list.map(({ id: _id, ...rest }) => rest);
    assert.deepEqual(strip(await listTrainingSlots(db)), strip(before));
  });
});

test("saveTrainingGrid: fehlende oder ungültige Liste ändert keine Zeile", async () => {
  await withDb(async (db) => {
    await db.insertInto("training_slots").values([slot(1)]).execute();
    const version = await trainingGridVersion(db);
    await assert.rejects(saveTrainingGrid(db, undefined, version), ValidationError);
    await assert.rejects(saveTrainingGrid(db, [item(1, "18:00", "18:75")], version), ValidationError);
    await assert.rejects(saveTrainingGrid(db, [item(1, "18:15", "19:00")], version), ValidationError);
    await assert.rejects(saveTrainingGrid(db, [item(5)], version), ValidationError);
    await assert.rejects(saveTrainingGrid(db, [item(1)], undefined), ValidationError);
    assert.equal((await listTrainingSlots(db)).length, 1);
  });
});

test("saveTrainingGrid: angrenzend ja, überschneidend nein", async () => {
  await withDb(async (db) => {
    const version = await trainingGridVersion(db);
    await assert.rejects(saveTrainingGrid(db, [item(1, "18:00", "19:00"), item(1, "18:30", "19:30")], version), ValidationError);
    await saveTrainingGrid(db, [item(1, "18:00", "19:00"), item(1, "19:00", "20:00", "JIC 1"), item(2, "18:30", "19:30")], version);
    assert.equal((await listTrainingSlots(db)).length, 3);
  });
});

test("saveTrainingGrid: ein veralteter zweiter Entwurf wird abgelehnt", async () => {
  await withDb(async (db) => {
    const stale = await trainingGridVersion(db);
    await saveTrainingGrid(db, [item(1)], stale);
    await assert.rejects(saveTrainingGrid(db, [item(2)], stale), ConflictError);
    assert.deepEqual((await listTrainingSlots(db)).map((s) => s.courtNumber), [1]);
  });
});

test("saveTrainingGrid: Zeiten neben dem Raster im Editorbereich stoppen das Speichern", async () => {
  await withDb(async (db) => {
    await db.insertInto("training_slots").values([slot(2, "18:15", "19:00")]).execute();
    await assert.rejects(saveTrainingGrid(db, [item(1)], await trainingGridVersion(db)), /Halbstundenraster/);
    assert.equal((await listTrainingSlots(db)).length, 1);
  });
});
