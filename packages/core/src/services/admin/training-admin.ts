/**
 * Admin-Verwaltung der Trainingsslots als Wochenraster.
 * Gespeichert wird gesammelt genau der Bereich, den der Editor zeigt: Montag–Freitag, 18:00–22:00,
 * Plätze 1–4 (5 und 6 gehören der Tennisschule und bleiben unberührt).
 */
import { createHash } from "node:crypto";
import {
  PUBLIC_TRAINING_COURTS,
  TRAINING_DAYS,
  TRAINING_GRID_SLOTS,
  TRAINING_WINDOW_END,
  TRAINING_WINDOW_START,
  type AdminTrainingSlot,
  type TrainingDay,
} from "@tcw/shared";
import { sql } from "kysely";
import type { TcwDb } from "../../db/kysely.js";
import { ConflictError, runDatabaseWrite, ValidationError } from "./errors.js";

const MIN_COURT = PUBLIC_TRAINING_COURTS[0];
const MAX_COURT = PUBLIC_TRAINING_COURTS.at(-1)!;
/** Zeiten, die der Editor darstellen kann: die Grenzen des 30-Minuten-Rasters. */
const GRID_TIMES = new Set([...TRAINING_GRID_SLOTS.map((s) => s.from), TRAINING_WINDOW_END]);

export interface GridItem {
  day: string;
  time_from: string;
  time_to: string;
  court_number: number;
  team_id?: number | string | null;
  label_override?: string;
}

interface SlotRow {
  id: number;
  day: string;
  time_from: string;
  time_to: string;
  court_number: number;
  team_id: number | null;
  label_override: string;
  display_label: string;
}

/** Die Zeilen, die der Editor bearbeitet und ein Speichern ersetzt. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- gilt für select- und delete-Abfragen gleichermassen
function inEditorRange<Q extends { where: (...args: any[]) => Q }>(query: Q): Q {
  return query
    .where("day", "in", [...TRAINING_DAYS])
    .where("time_from", ">=", TRAINING_WINDOW_START)
    .where("time_to", "<=", TRAINING_WINDOW_END)
    .where("court_number", ">=", MIN_COURT)
    .where("court_number", "<=", MAX_COURT);
}

type VersionRow = Pick<SlotRow, "day" | "time_from" | "time_to" | "court_number" | "team_id" | "label_override">;
/** Fingerabdruck des Editorbereichs: ein Speichern auf einem veralteten Stand wird erkannt. */
function gridVersion(rows: VersionRow[]): string {
  const lines = rows
    .map((r) => [r.day, r.time_from, r.time_to, r.court_number, r.team_id ?? "", r.label_override].join("|"))
    .sort((a, b) => a.localeCompare(b));
  return createHash("sha256").update(lines.join("\n")).digest("hex").slice(0, 16);
}

export async function trainingGridVersion(database: TcwDb): Promise<string> {
  return gridVersion(await inEditorRange(database.selectFrom("training_slots").selectAll()).execute());
}

export async function listTrainingSlots(database: TcwDb): Promise<AdminTrainingSlot[]> {
  const rows: SlotRow[] = await database
    .selectFrom("training_slots as s")
    .leftJoin("team as t", "t.id", "s.team_id")
    .select([
      "s.id", "s.day", "s.time_from", "s.time_to", "s.court_number", "s.team_id", "s.label_override",
      sql<string>`CASE WHEN s.team_id IS NOT NULL
                   THEN trim(t.gender || ' ' || t.category || ' ' || t.liga)
                   ELSE s.label_override END`.as("display_label"),
    ])
    .orderBy("s.time_from")
    .orderBy("s.time_to")
    .orderBy("s.court_number")
    .orderBy("s.id")
    .execute();

  return rows.map((row) => ({
    id: row.id,
    day: row.day as TrainingDay,
    timeFrom: row.time_from,
    timeTo: row.time_to,
    courtNumber: row.court_number,
    teamId: row.team_id,
    labelOverride: row.label_override,
    displayLabel: row.display_label,
  }));
}

interface NormalizedGridItem {
  day: string;
  timeFrom: string;
  timeTo: string;
  courtNumber: number;
  teamId: number | null;
  labelOverride: string;
}

function validateGridItem(item: GridItem): NormalizedGridItem | null {
  if (!(TRAINING_DAYS as readonly string[]).includes(item.day)) {
    throw new ValidationError("Ungültiger Tag.");
  }
  if (!GRID_TIMES.has(item.time_from) || !GRID_TIMES.has(item.time_to)) {
    throw new ValidationError("Zeiten nur auf dem Halbstundenraster zwischen 18:00 und 22:00.");
  }
  if (item.time_from >= item.time_to) {
    throw new ValidationError("time_to muss nach time_from liegen.");
  }
  const courtNumber = Number(item.court_number);
  if (!Number.isInteger(courtNumber) || courtNumber < MIN_COURT || courtNumber > MAX_COURT) {
    throw new ValidationError("court_number muss zwischen 1 und 4 liegen.");
  }

  const teamId = item.team_id == null || item.team_id === "" ? null : Number(item.team_id);
  const labelOverride = (item.label_override ?? "").trim();
  if (teamId === null && labelOverride === "") {
    return null; // leere Zelle – wird übersprungen
  }
  if (teamId !== null && (!Number.isInteger(teamId) || teamId <= 0)) {
    throw new ValidationError("team_id ist ungültig.");
  }
  return {
    day: item.day,
    timeFrom: item.time_from,
    timeTo: item.time_to,
    courtNumber,
    teamId,
    labelOverride: teamId !== null ? "" : labelOverride,
  };
}

/** Pro Tag und Platz dürfen sich Slots nicht überschneiden (angrenzend ist erlaubt). */
function assertNoOverlap(items: NormalizedGridItem[]): void {
  const byPlace = new Map<string, NormalizedGridItem[]>();
  for (const item of items) {
    const key = `${item.day}|${item.courtNumber}`;
    byPlace.set(key, [...(byPlace.get(key) ?? []), item]);
  }
  for (const list of byPlace.values()) {
    const sorted = [...list].sort((a, b) => a.timeFrom.localeCompare(b.timeFrom));
    for (let i = 1; i < sorted.length; i++) {
      const [before, after] = [sorted[i - 1]!, sorted[i]!];
      if (after.timeFrom < before.timeTo) {
        throw new ValidationError(`${after.day}, Platz ${after.courtNumber}: ${before.timeFrom}–${before.timeTo} und ${after.timeFrom}–${after.timeTo} überschneiden sich.`);
      }
    }
  }
}

/**
 * Ersetzt den Editorbereich. version: der Stand, auf dem der Entwurf beruht (aus trainingGridVersion);
 * hat ein anderer Admin inzwischen gespeichert, bricht das Speichern ohne Änderung ab.
 */
export async function saveTrainingGrid(database: TcwDb, items: unknown, version: unknown): Promise<void> {
  if (!Array.isArray(items)) {
    throw new ValidationError("items muss eine Liste sein.");
  }
  if (typeof version !== "string" || version === "") {
    throw new ValidationError("Version des Trainingsrasters fehlt.");
  }
  const normalized = (items as GridItem[]).map(validateGridItem).filter((item): item is NormalizedGridItem => item !== null);
  assertNoOverlap(normalized);

  await runDatabaseWrite(() =>
    database.transaction().execute(async (trx) => {
      // Zwei Admins speichern nacheinander, nie verschränkt: der zweite sieht den Stand des ersten.
      await sql`LOCK TABLE training_slots IN SHARE ROW EXCLUSIVE MODE`.execute(trx);
      const current = await inEditorRange(trx.selectFrom("training_slots").selectAll()).execute();
      if (gridVersion(current) !== version) {
        throw new ConflictError("Das Trainingsraster wurde inzwischen geändert. Bitte neu laden und die Änderung wiederholen.");
      }
      // Was der Editor nicht darstellen kann, würde er stillschweigend löschen.
      const hidden = current.find((r) => !GRID_TIMES.has(r.time_from) || !GRID_TIMES.has(r.time_to));
      if (hidden) {
        throw new ValidationError(`${hidden.day}, Platz ${hidden.court_number}: ${hidden.time_from}–${hidden.time_to} liegt nicht auf dem Halbstundenraster und würde verloren gehen. Bitte zuerst bereinigen.`);
      }
      await inEditorRange(trx.deleteFrom("training_slots")).execute();
      if (normalized.length === 0) return;
      await trx
        .insertInto("training_slots")
        .values(
          normalized.map((item) => ({
            day: item.day,
            time_from: item.timeFrom,
            time_to: item.timeTo,
            court_number: item.courtNumber,
            team_id: item.teamId,
            label_override: item.labelOverride,
          })),
        )
        .execute();
    }),
  );
}
