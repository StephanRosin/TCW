/** Kysely connection of all apps: PostgreSQL only (DATABASE_URL). */
import { Kysely, PostgresDialect, sql } from "kysely";
import pg from "pg";
import type { TcwSchema } from "./types.js";

export type TcwDb = Kysely<TcwSchema>;

const INT8_OID = 20;
const NUMERIC_OID = 1700;
const DATE_OID = 1082;

/**
 * pg hands bigint (count, sum over integer) and numeric back as strings; the services expect
 * numbers. All values here stay far below 2^53. Set per pool, never globally.
 */
function typeParser(oid: number, format?: "text" | "binary") {
  if (oid === INT8_OID || oid === NUMERIC_OID) return Number;
  // Wall-clock dates stay "YYYY-MM-DD" strings: pg's default makes a Date at local midnight.
  if (oid === DATE_OID) return String;
  return pg.types.getTypeParser(oid, format);
}
const PG_TYPES = { getTypeParser: typeParser as typeof pg.types.getTypeParser };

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

/** Schemas of the shared Spielbetrieb/Waidcup database in PostgreSQL. */
export const TCW_SEARCH_PATH = ["spielbetrieb", "tournament", "waidcup", "core", "helfer"] as const;

/** Spielbetrieb/Waidcup database. An empty URL is an error: there is no file fallback any more. */
export function openTcwDb(databaseUrl: string): TcwDb {
  if (!databaseUrl) throw new Error("DATABASE_URL fehlt: Spielbetrieb und Waidcup laufen nur auf PostgreSQL.");
  return openPgKysely<TcwSchema>({ connectionString: databaseUrl, searchPath: TCW_SEARCH_PATH });
}

/** Current time in the stored text format (inherited from SQLite's datetime('now')): UTC 'YYYY-MM-DD HH:MM:SS'. */
export function sqliteNow(now: Date = new Date()): string {
  return now.toISOString().slice(0, 19).replace("T", " ");
}

/** Database part of /api/health: the backend, and the error when it does not answer. */
export async function databaseHealth<S>(db: Kysely<S>): Promise<{ database: "postgres"; error?: string }> {
  const database = "postgres";
  try {
    await sql`select 1`.execute(db);
    return { database };
  } catch (error) {
    return { database, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * A writing app on PostgreSQL only where its source is marked as switched (core.cutover, migration
 * 0002, set by the B4 cut-over). Guards against pointing a writer at a freshly migrated, empty
 * database instead of the live one.
 */
export async function assertSwitchedToPostgres<S>(db: Kysely<S>, source: "ic" | "helfer"): Promise<void> {
  const { rows } = await sql<{ n: number }>`select count(*) as n from core.cutover where source = ${source}`.execute(db);
  if (Number(rows[0]?.n) === 0) {
    throw new Error(`DATABASE_URL ist gesetzt, aber „${source}“ ist in dieser Datenbank nicht als umgestellt markiert (core.cutover): falsche Datenbank?`);
  }
}
