/**
 * Copies the SQLite databases into PostgreSQL and verifies the result (Phase B1 shadow copy), and
 * back from PostgreSQL into SQLite for the rollback after the cut-over (Phase B4).
 *
 * The copy replaces the target tables in one transaction, keeping original ids. The verifier
 * compares row count and a sha256 per table: rows are sorted by primary key in JS (not by either
 * database's collation) and serialised as JSON, so a value that changed type ('5' vs 5) or text
 * counts as a mismatch, not only a changed value.
 */
import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import type pg from "pg";

export type SourceName = "ic" | "helfer";
export type Sources = Partial<Record<SourceName, Database.Database>>;

interface TableSpec {
  source: SourceName;
  table: string;
  /** Target as schema.table. */
  target: string;
  key: string[];
}

/** Parents before children, so the inserts satisfy the foreign keys. */
export const TABLES: readonly TableSpec[] = [
  { source: "ic", table: "player_registry", target: "core.player_registry", key: ["id"] },
  { source: "ic", table: "teams", target: "spielbetrieb.teams", key: ["id"] },
  { source: "ic", table: "players", target: "spielbetrieb.players", key: ["id"] },
  { source: "ic", table: "training_slots", target: "spielbetrieb.training_slots", key: ["id"] },
  { source: "ic", table: "ranking_changes", target: "spielbetrieb.ranking_changes", key: ["id"] },
  { source: "ic", table: "matches", target: "spielbetrieb.matches", key: ["id"] },
  { source: "ic", table: "settings", target: "spielbetrieb.settings", key: ["key"] },
  { source: "ic", table: "agenda_events", target: "spielbetrieb.agenda_events", key: ["event_id"] },
  { source: "ic", table: "import_state", target: "tournament.import_state", key: ["key"] },
  { source: "ic", table: "swisstennis_cache", target: "tournament.swisstennis_cache", key: ["cache_key"] },
  { source: "ic", table: "tournaments", target: "tournament.tournaments", key: ["id"] },
  { source: "ic", table: "tournament_events", target: "tournament.tournament_events", key: ["tournament_id", "event_id"] },
  { source: "ic", table: "tournament_players", target: "tournament.tournament_players", key: ["tournament_id", "event_id", "player_key"] },
  { source: "ic", table: "tournament_matches", target: "tournament.tournament_matches", key: ["tournament_id", "event_id", "match_key"] },
  { source: "ic", table: "tournament_event_extras", target: "tournament.tournament_event_extras", key: ["tournament_id", "event_id"] },
  { source: "ic", table: "player_matches", target: "tournament.player_matches", key: ["match_uid"] },
  { source: "ic", table: "encounter_detail_state", target: "tournament.encounter_detail_state", key: ["competition_code", "encount_id"] },
  { source: "ic", table: "waidcup_payments", target: "waidcup.waidcup_payments", key: ["tournament_id", "person_key"] },
  { source: "ic", table: "waidcup_checkin", target: "waidcup.waidcup_checkin", key: ["tournament_id", "person_key", "day"] },
  { source: "helfer", table: "einstellungen", target: "helferpunkte.einstellungen", key: ["schluessel"] },
  { source: "helfer", table: "events", target: "helferpunkte.events", key: ["id"] },
  { source: "helfer", table: "teams", target: "helferpunkte.teams", key: ["id"] },
  { source: "helfer", table: "personen", target: "helferpunkte.personen", key: ["id"] },
  { source: "helfer", table: "einsaetze", target: "helferpunkte.einsaetze", key: ["person_id", "event_id"] },
];

/** Source tables that are intentionally not copied. */
const NOT_COPIED: Record<SourceName, readonly string[]> = {
  ic: ["opponent_url_cache"],
  helfer: [],
};

/** Marker table in a switched SQLite file (same name as MOVED_TO_POSTGRES in @tcw/core). */
export const MOVED_TO_POSTGRES = "moved_to_postgres";

/** True when the SQLite file carries the cut-over marker table. */
export function isMoved(db: Database.Database): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(MOVED_TO_POSTGRES) !== undefined;
}

/** Advisory lock shared with the marker change in cutover.ts: a copy never runs while a marker is set or cleared. */
export const CUTOVER_LOCK = 72_390_010;

/** PostgreSQL allows 65,535 bind parameters per statement. */
const MAX_PARAMS = 60_000;

type Row = Record<string, unknown>;

const quote = (identifier: string): string => `"${identifier.replaceAll('"', '""')}"`;
const quoteTarget = (target: string): string => target.split(".").map(quote).join(".");

/**
 * Plain UTF-16 code-unit order. Deliberately not localeCompare: the order must not depend on the
 * machine's locale, only be the same for both sides.
 */
function byCodeUnit(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** "($1, $2, …)" for row r of a multi-row INSERT with the given number of columns. */
function placeholders(row: number, width: number): string {
  const numbers = Array.from({ length: width }, (_, c) => `$${row * width + c + 1}`);
  return `(${numbers.join(", ")})`;
}

function specsFor(sources: Sources): TableSpec[] {
  return TABLES.filter((spec) => sources[spec.source] !== undefined);
}

function sourceColumns(db: Database.Database, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${quote(table)})`).all() as Array<{ name: string }>).map((c) => c.name);
}

async function targetColumns(client: pg.ClientBase, target: string): Promise<string[]> {
  const [schema, table] = target.split(".");
  const { rows } = await client.query<{ column_name: string }>(
    "SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position",
    [schema, table],
  );
  return rows.map((row) => row.column_name);
}

/** Fails if a source has a table or column the target does not know: schema drift must be loud. */
async function checkSchemas(sources: Sources, client: pg.ClientBase): Promise<Map<string, string[]>> {
  const columns = new Map<string, string[]>();
  for (const [name, db] of Object.entries(sources) as Array<[SourceName, Database.Database]>) {
    const listed = new Set([...TABLES.filter((s) => s.source === name).map((s) => s.table), ...NOT_COPIED[name], MOVED_TO_POSTGRES]);
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>).map((t) => t.name);
    const unknown = tables.filter((table) => !listed.has(table));
    if (unknown.length > 0) throw new Error(`${name}: tables not mapped to PostgreSQL: ${unknown.join(", ")}`);
  }
  for (const spec of specsFor(sources)) {
    const db = sources[spec.source] as Database.Database;
    const source = sourceColumns(db, spec.table);
    if (source.length === 0) throw new Error(`${spec.source}.${spec.table}: table missing in SQLite`);
    const target = await targetColumns(client, spec.target);
    const missing = source.filter((c) => !target.includes(c));
    const extra = target.filter((c) => !source.includes(c));
    if (missing.length > 0 || extra.length > 0) {
      throw new Error(`${spec.target}: columns differ (missing in PostgreSQL: ${missing.join(", ") || "-"}; only in PostgreSQL: ${extra.join(", ") || "-"})`);
    }
    columns.set(spec.target, source);
  }
  return columns;
}

/** Last id handed out by an AUTOINCREMENT table, 0 when SQLite keeps no sequence for it. */
function autoincrementSeq(db: Database.Database, table: string): number {
  const hasSequences = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'").get();
  if (!hasSequences) return 0;
  const row = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = ?").get(table) as { seq: number } | undefined;
  return row?.seq ?? 0;
}

/**
 * Sources already switched to PostgreSQL (migration 0002, core.cutover). Copying SQLite over them
 * would TRUNCATE what the apps wrote since the cut-over.
 */
async function switchedAmong(sources: Sources, client: pg.ClientBase): Promise<string[]> {
  const names = Object.keys(sources).filter((name) => sources[name as SourceName] !== undefined);
  const { rows } = await client.query<{ source: string }>(
    "SELECT source FROM core.cutover WHERE source = ANY($1) ORDER BY source",
    [names],
  );
  return rows.map((row) => row.source);
}

/** Replaces the target tables of the given sources with the SQLite contents, in one transaction. */
export async function copySqliteToPg(sources: Sources, client: pg.ClientBase): Promise<Record<string, number>> {
  const moved = Object.entries(sources).filter(([, db]) => db !== undefined && isMoved(db)).map(([name]) => name);
  if (moved.length > 0) {
    throw new Error(`Schattenkopie verweigert: ${moved.join(", ")} ist als umgezogen markiert (${MOVED_TO_POSTGRES}) – die Daten liegen in PostgreSQL.`);
  }
  const columns = await checkSchemas(sources, client);
  const specs = specsFor(sources);
  const counts: Record<string, number> = {};

  await client.query("BEGIN");
  try {
    // Same lock as the cut-over script takes to set the marker: a copy and a cut-over never overlap.
    await client.query("SELECT pg_advisory_xact_lock($1)", [CUTOVER_LOCK]);
    const switched = await switchedAmong(sources, client);
    if (switched.length > 0) {
      throw new Error(`Schattenkopie verweigert: ${switched.join(", ")} läuft schon auf PostgreSQL – die Kopie würde Live-Daten löschen.`);
    }
    await client.query(`TRUNCATE ${specs.map((s) => quoteTarget(s.target)).join(", ")}`);
    for (const spec of specs) {
      const cols = columns.get(spec.target) as string[];
      const rows = (sources[spec.source] as Database.Database).prepare(`SELECT * FROM ${quote(spec.table)}`).all() as Row[];
      const batch = Math.max(1, Math.floor(MAX_PARAMS / cols.length));
      for (let start = 0; start < rows.length; start += batch) {
        const chunk = rows.slice(start, start + batch);
        const values = chunk.map((_, r) => placeholders(r, cols.length));
        await client.query(
          `INSERT INTO ${quoteTarget(spec.target)} (${cols.map(quote).join(", ")}) VALUES ${values.join(", ")}`,
          chunk.flatMap((row) => cols.map((col) => row[col])),
        );
      }
      if (cols.includes("id") && spec.key.length === 1 && spec.key[0] === "id") {
        // Identity continues after the highest id ever handed out: SQLite AUTOINCREMENT never reuses
        // ids of deleted rows (sqlite_sequence), so neither may PostgreSQL.
        const last = Math.max(0, autoincrementSeq(sources[spec.source] as Database.Database, spec.table));
        await client.query(
          `SELECT setval(pg_get_serial_sequence($1, 'id'), GREATEST(COALESCE(MAX(id), 0), $2::integer, 1), GREATEST(COALESCE(MAX(id), 0), $2::integer) > 0) FROM ${quoteTarget(spec.target)}`,
          [spec.target, last],
        );
      }
      counts[spec.target] = rows.length;
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
  return counts;
}

/** Highest id PostgreSQL has handed out for a table with an identity column, 0 when none yet. */
async function lastIdentity(client: pg.ClientBase, target: string): Promise<number> {
  const { rows } = await client.query<{ seq: string | null }>("SELECT pg_get_serial_sequence($1, 'id') AS seq", [target]);
  const seq = rows[0]?.seq;
  if (!seq) return 0;
  const state = await client.query<{ last_value: number; is_called: boolean }>(`SELECT last_value, is_called FROM ${seq}`);
  const row = state.rows[0];
  return row?.is_called ? Number(row.last_value) : 0;
}

/**
 * Replaces the SQLite tables of the given sources with the PostgreSQL contents (rollback after the
 * cut-over). Children are emptied before parents and parents filled first, all in one SQLite
 * transaction per source. AUTOINCREMENT tables keep counting after the highest id PostgreSQL ever
 * handed out, so no id is reused after a switch back. Verify afterwards with verifySqliteVsPg.
 */
export async function copyPgToSqlite(sources: Sources, client: pg.ClientBase): Promise<Record<string, number>> {
  const columns = await checkSchemas(sources, client);
  const specs = specsFor(sources);
  const rowsByTarget = new Map<string, Row[]>();
  const lastIds = new Map<string, number>();
  // Read everything in one snapshot, so the copy is consistent even while the apps keep writing.
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    for (const spec of specs) {
      const cols = columns.get(spec.target) as string[];
      const { rows } = await client.query<Row>(
        `SELECT ${cols.map(quote).join(", ")} FROM ${quoteTarget(spec.target)} ORDER BY ${spec.key.map(quote).join(", ")}`,
      );
      rowsByTarget.set(spec.target, rows);
      if (cols.includes("id")) lastIds.set(spec.target, await lastIdentity(client, spec.target));
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }

  const counts: Record<string, number> = {};
  for (const [name, db] of Object.entries(sources) as Array<[SourceName, Database.Database | undefined]>) {
    if (!db) continue;
    const own = specs.filter((spec) => spec.source === name);
    const hasSequences = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'").get();
    db.transaction(() => {
      for (const spec of [...own].reverse()) db.prepare(`DELETE FROM ${quote(spec.table)}`).run();
      for (const spec of own) {
        const cols = columns.get(spec.target) as string[];
        const insert = db.prepare(`INSERT INTO ${quote(spec.table)} (${cols.map(quote).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`);
        const rows = rowsByTarget.get(spec.target) as Row[];
        for (const row of rows) insert.run(...cols.map((col) => row[col]));
        counts[spec.target] = rows.length;
        const autoincrement = hasSequences && db.prepare("SELECT 1 FROM sqlite_sequence WHERE name = ?").get(spec.table);
        const isAutoincrement = /AUTOINCREMENT/i.test(
          (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(spec.table) as { sql: string }).sql,
        );
        if (isAutoincrement) {
          const maxId = (db.prepare(`SELECT coalesce(max(id), 0) AS m FROM ${quote(spec.table)}`).get() as { m: number }).m;
          const seq = Math.max(maxId, lastIds.get(spec.target) ?? 0);
          if (autoincrement) db.prepare("UPDATE sqlite_sequence SET seq = ? WHERE name = ?").run(seq, spec.table);
          else if (seq > 0) db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)").run(spec.table, seq);
        }
      }
    })();
  }
  return counts;
}

export interface TableCheck {
  target: string;
  sourceRows: number;
  targetRows: number;
  sourceHash: string;
  targetHash: string;
  ok: boolean;
  /** Primary key of the first differing row, when the contents differ. */
  firstDifference?: string;
}

function canonical(value: unknown, where: string): unknown {
  // JSON would turn Infinity and NaN into null and hide a change between them.
  if (typeof value === "number" && !Number.isFinite(value)) throw new Error(`${where}: non-finite number ${value}`);
  if (value === null || typeof value === "string" || typeof value === "number") return value;
  throw new Error(`${where}: unsupported value type ${typeof value}`);
}

/** Rows as canonical JSON lines, sorted by primary key with plain code-unit comparison. */
function canonicalRows(rows: Row[], columns: string[], key: string[], where: string): Array<[string, string]> {
  const lines = rows.map((row): [string, string] => [
    JSON.stringify(key.map((k) => canonical(row[k], where))),
    JSON.stringify(columns.map((c) => canonical(row[c], `${where}.${c}`))),
  ]);
  return lines.sort(([a], [b]) => byCodeUnit(a, b));
}

const hashLines = (lines: Array<[string, string]>): string =>
  lines.reduce((hash, [, line]) => hash.update(line).update("\n"), createHash("sha256")).digest("hex");

/** Compares every copied table between SQLite and PostgreSQL. */
export async function verifySqliteVsPg(sources: Sources, client: pg.ClientBase): Promise<TableCheck[]> {
  const columns = await checkSchemas(sources, client);
  const checks: TableCheck[] = [];
  for (const spec of specsFor(sources)) {
    const cols = [...(columns.get(spec.target) as string[])].sort(byCodeUnit);
    const source = canonicalRows(
      (sources[spec.source] as Database.Database).prepare(`SELECT * FROM ${quote(spec.table)}`).all() as Row[],
      cols, spec.key, `${spec.source}.${spec.table}`,
    );
    const target = canonicalRows(
      (await client.query<Row>(`SELECT ${cols.map(quote).join(", ")} FROM ${quoteTarget(spec.target)}`)).rows,
      cols, spec.key, spec.target,
    );
    const sourceHash = hashLines(source);
    const targetHash = hashLines(target);
    const check: TableCheck = {
      target: spec.target,
      sourceRows: source.length,
      targetRows: target.length,
      sourceHash,
      targetHash,
      ok: source.length === target.length && sourceHash === targetHash,
    };
    if (!check.ok) {
      const index = source.findIndex((line, i) => line[1] !== target[i]?.[1]);
      check.firstDifference = (source[index] ?? target[source.length])?.[0];
    }
    checks.push(check);
  }
  return checks;
}
