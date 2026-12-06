/**
 * Kysely connection for all apps (B3): PostgreSQL when a DATABASE_URL is given, otherwise the
 * SQLite file. Both dialects run the same query-builder code; the few dialect differences are
 * handled at the call site with `isPostgres(db)`.
 */
import Database from "better-sqlite3";
import { Kysely, PostgresAdapter, PostgresDialect, sql, SqliteDialect } from "kysely";
import pg from "pg";
import { openDatabase } from "./connection.js";
import type { TcwSchema } from "./types.js";

export type TcwDb = Kysely<TcwSchema>;

const INT8_OID = 20;
const NUMERIC_OID = 1700;

/**
 * pg hands bigint (count, sum over integer) and numeric back as strings, SQLite as numbers. All
 * values here stay far below 2^53, so both become numbers. Set per pool, never globally.
 */
const PG_TYPES = {
  getTypeParser: ((oid: number, format?: "text" | "binary") =>
    oid === INT8_OID || oid === NUMERIC_OID ? Number : pg.types.getTypeParser(oid, format)) as typeof pg.types.getTypeParser,
};

export interface PgOptions {
  connectionString: string;
  /** Schemas the unqualified table names resolve to, in order. */
  searchPath: readonly string[];
  /** Pool size; the apps need few connections. */
  max?: number;
  /** Tests only: act as this app role (the session user must be a member), so grants are exercised. */
  role?: string;
}

/** Kysely over a pg pool with its own search_path and type parsers. */
export function openPgKysely<S>(options: PgOptions): Kysely<S> {
  const searchPath = options.searchPath.join(",");
  if (!/^[a-z_,]+$/.test(searchPath)) throw new Error(`invalid search_path: ${searchPath}`);
  if (options.role !== undefined && !/^[a-z_]+$/.test(options.role)) throw new Error(`invalid role: ${options.role}`);
  const role = options.role === undefined ? "" : ` -c role=${options.role}`;
  const pool = new pg.Pool({
    connectionString: options.connectionString,
    max: options.max ?? 5,
    // No hanging requests: a dead network path, an exhausted pool (waiting for a free client counts
    // against connectionTimeoutMillis) or a stuck lock holder fails instead of waiting forever.
    connectionTimeoutMillis: 5_000,
    options: `-c search_path=${searchPath} -c statement_timeout=60000 -c lock_timeout=15000${role}`,
    types: PG_TYPES,
  });
  // An idle connection that breaks (database restart) emits 'error'; unhandled it would end the process.
  // The pool drops the client and the next query opens a new one.
  pool.on("error", (error) => {
    console.error(`PostgreSQL-Verbindung verloren (${searchPath}): ${error.message}`);
  });
  return new Kysely<S>({ dialect: new PostgresDialect({ pool }) });
}

/** Kysely over an already opened better-sqlite3 handle (closing Kysely closes the handle). */
export function sqliteKysely<S>(database: Database.Database): Kysely<S> {
  return new Kysely<S>({ dialect: new SqliteDialect({ database }) });
}

/** Schemas of the shared Spielbetrieb/Waidcup database in PostgreSQL. */
export const TCW_SEARCH_PATH = ["spielbetrieb", "tournament", "waidcup", "core"] as const;

export interface TcwDbOptions {
  /** PostgreSQL connection; when set, the SQLite file is not touched. */
  databaseUrl?: string;
  /** SQLite file, used when no databaseUrl is given. */
  filePath: string;
  readonly?: boolean;
}

export function openTcwDb(options: TcwDbOptions): TcwDb {
  if (options.databaseUrl) {
    return openPgKysely<TcwSchema>({ connectionString: options.databaseUrl, searchPath: TCW_SEARCH_PATH });
  }
  return sqliteKysely<TcwSchema>(openDatabase({ filePath: options.filePath, readonly: options.readonly }));
}

export function isPostgres<S>(db: Kysely<S>): boolean {
  return db.getExecutor().adapter instanceof PostgresAdapter;
}

/** Current time in the stored text format of SQLite's datetime('now'): UTC 'YYYY-MM-DD HH:MM:SS'. */
export function sqliteNow(now: Date = new Date()): string {
  return now.toISOString().slice(0, 19).replace("T", " ");
}

/** Database part of /api/health: which backend, and the error when it does not answer. */
export async function databaseHealth<S>(db: Kysely<S>): Promise<{ database: "postgres" | "sqlite"; error?: string }> {
  const database = isPostgres(db) ? "postgres" : "sqlite";
  try {
    await sql`select 1`.execute(db);
    return { database };
  } catch (error) {
    return { database, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * A writing app on PostgreSQL only after its source is switched (core.cutover, migration 0002).
 * Before that the nightly shadow copy replaces the PostgreSQL tables and would silently drop every
 * write, so a DATABASE_URL set too early is an error. No-op on SQLite.
 */
export async function assertSwitchedToPostgres<S>(db: Kysely<S>, source: "ic" | "helfer"): Promise<void> {
  if (!isPostgres(db)) return;
  const { rows } = await sql<{ n: number }>`select count(*) as n from core.cutover where source = ${source}`.execute(db);
  if (Number(rows[0]?.n) === 0) {
    throw new Error(`DATABASE_URL ist gesetzt, aber „${source}“ ist noch nicht auf PostgreSQL umgestellt (scripts/pg-cutover.ts switch): die nächtliche Schattenkopie würde jeden Schreibvorgang löschen.`);
  }
}
