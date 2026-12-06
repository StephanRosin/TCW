/**
 * SQLite-Verbindung des TCW Spielbetriebs.
 *
 * Eine geöffnete Verbindung pro Prozess. Fremdschlüssel sind aktiv, WAL sorgt
 * für gleichzeitige Lese-/Schreibzugriffe von Public- und Admin-Prozess.
 */
import { dirname } from "node:path";
import { mkdirSync } from "node:fs";
import Database from "better-sqlite3";
import { SCHEMA_SQL } from "./schema.js";

export type TcwDatabase = Database.Database;

/** Ergänzt eine Spalte idempotent (bestehende DBs erhalten neue Felder). */
function ensureColumn(database: TcwDatabase, table: string, column: string, definition: string): void {
  const columns = database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!columns.some((entry) => entry.name === column)) {
    database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/**
 * Written into the SQLite file by the cut-over (scripts/pg-cutover.ts, same name in @tcw/db):
 * the data lives in PostgreSQL now. Opening the file anyway would let an app without
 * DATABASE_URL write into a frozen copy that nobody reads, so it is an error.
 */
export const MOVED_TO_POSTGRES = "moved_to_postgres";

export function assertNotMovedToPostgres(database: Database.Database, filePath: string): void {
  const moved = database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(MOVED_TO_POSTGRES);
  if (moved) {
    database.close();
    throw new Error(`${filePath} ist auf PostgreSQL umgezogen: DATABASE_URL fehlt (Rückweg nur über scripts/pg-cutover.ts rollback).`);
  }
}

export interface DatabaseOptions {
  /** Pfad zur SQLite-Datei. */
  filePath: string;
  /** Nur lesend öffnen (für den Public-Prozess empfohlen). */
  readonly?: boolean;
}

/**
 * Öffnet die Datenbank, wendet die Pragmas an und stellt das Schema sicher.
 * Bei `readonly` wird das Schema nicht verändert (Public-Prozess).
 */
export function openDatabase(options: DatabaseOptions): TcwDatabase {
  if (!options.readonly) {
    mkdirSync(dirname(options.filePath), { recursive: true });
  }
  const database = new Database(options.filePath, { readonly: options.readonly ?? false });
  assertNotMovedToPostgres(database, options.filePath);
  database.pragma("journal_mode = WAL");
  database.pragma("foreign_keys = ON");
  if (!options.readonly) {
    database.exec(SCHEMA_SQL);
    // Nachträglich ergänzte Spalten (bestehende Datenbanken).
    ensureColumn(database, "tournament_matches", "result_seen_at", "TEXT");
    // Harter Fremdschlüssel: welcher Register-Eintrag zu diesem Kaderspieler gehört.
    ensureColumn(database, "players", "registry_id", "INTEGER REFERENCES player_registry(id)");
    // Weiche (nullable, ohne FK-Constraint) Register-Verknüpfung auf den Feed-Tabellen.
    ensureColumn(database, "tournament_players", "registry_id", "INTEGER");
    ensureColumn(database, "tournament_players", "registry_id_2", "INTEGER");
    // Bezahlt-Tracking: Status-Spalte (Altbestand mit nur paid-Flag → 'paid').
    ensureColumn(database, "waidcup_payments", "status", "TEXT NOT NULL DEFAULT 'paid'");
    for (const slot of ["s1p1", "s1p2", "s2p1", "s2p2"]) {
      ensureColumn(database, "player_matches", `${slot}_registry_id`, "INTEGER");
    }
  }
  return database;
}
