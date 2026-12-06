/**
 * Cut-over of a source from SQLite to PostgreSQL and back (Phase B4). Both directions are
 * idempotent: a failed run can simply be repeated, and the SQLite marker decides what is left to do.
 *
 * switch:   copy SQLite -> PostgreSQL, verify, mark the SQLite file as moved (the apps and the
 *           shadow copy refuse it), then mark the source in core.cutover. A re-run after a failed
 *           marker only verifies and sets the marker: the file no longer changes.
 * rollback: copy PostgreSQL -> SQLite, verify, unmark the SQLite file, then unmark core.cutover.
 *           A file without the marker is never overwritten (already restored, or the wrong path):
 *           only core.cutover is cleared.
 *
 * shadow: connection of tcw_shadow (copies). migrator: connection of tcw_migrator (owner of the
 * marker table). The apps must be stopped; rollback checks that no app login is connected.
 */
import type Database from "better-sqlite3";
import type pg from "pg";
import { copyPgToSqlite, copySqliteToPg, CUTOVER_LOCK, isMoved, MOVED_TO_POSTGRES, verifySqliteVsPg, type SourceName, type Sources } from "./sqlite-copy.js";

/** Login roles of the apps that write each source. */
const APP_LOGINS: Record<SourceName, string[]> = {
  ic: ["tcw_public", "tcw_admin", "tcw_waidcup"],
  helfer: ["tcw_helfer"],
};

function names(sources: Sources): SourceName[] {
  return (Object.keys(sources) as SourceName[]).filter((name) => sources[name] !== undefined).sort((a, b) => a.localeCompare(b));
}

export async function switchedSources(client: pg.ClientBase): Promise<SourceName[]> {
  const { rows } = await client.query<{ source: SourceName }>("SELECT source FROM core.cutover ORDER BY source");
  return rows.map((row) => row.source);
}

async function verify(sources: Sources, client: pg.ClientBase): Promise<void> {
  const bad = (await verifySqliteVsPg(sources, client)).filter((check) => !check.ok);
  if (bad.length > 0) {
    const list = bad.map((c) => `${c.target} (SQLite ${c.sourceRows}, PostgreSQL ${c.targetRows})`).join(", ");
    throw new Error(`Prüfung fehlgeschlagen: ${list}`);
  }
}

async function setMarkers(migrator: pg.ClientBase, sources: SourceName[], switched: boolean): Promise<void> {
  await migrator.query("BEGIN");
  try {
    await migrator.query("SELECT pg_advisory_xact_lock($1)", [CUTOVER_LOCK]);
    if (switched) {
      await migrator.query("INSERT INTO core.cutover (source) SELECT unnest($1::text[]) ON CONFLICT (source) DO NOTHING", [sources]);
    } else {
      await migrator.query("DELETE FROM core.cutover WHERE source = ANY($1)", [sources]);
    }
    await migrator.query("COMMIT");
  } catch (error) {
    await migrator.query("ROLLBACK");
    throw error;
  }
}

/** Subset of the sources whose SQLite file carries (or lacks) the moved marker. */
function pick(sources: Sources, wanted: SourceName[], moved: boolean): Sources {
  const subset: Sources = {};
  for (const name of wanted) {
    const db = sources[name] as Database.Database;
    if (isMoved(db) === moved) subset[name] = db;
  }
  return subset;
}

/** The SQLite handles must be writable and belong to the stopped apps' live files. */
export async function switchToPostgres(sources: Sources, shadow: pg.ClientBase, migrator: pg.ClientBase): Promise<void> {
  const wanted = names(sources);
  const switched = await switchedSources(migrator);
  const done = wanted.filter((name) => switched.includes(name) && isMoved(sources[name] as Database.Database));
  if (done.length > 0) throw new Error(`Schon auf PostgreSQL: ${done.join(", ")}`);
  const halfBack = wanted.filter((name) => switched.includes(name));
  if (halfBack.length > 0) {
    throw new Error(`${halfBack.join(", ")}: in PostgreSQL umgestellt, die SQLite-Datei aber nicht – ein Rollback ist halb gelaufen, erst rollback wiederholen.`);
  }

  const fresh = pick(sources, wanted, false);
  // Marked by an earlier, failed run: unchanged since (nothing opens them), so verifying is enough.
  const earlier = pick(sources, wanted, true);
  const dbs = Object.values(fresh) as Database.Database[];
  try {
    // Holds the SQLite write lock from copy to marker: an app that still runs cannot slip a write in.
    for (const db of dbs) db.exec("BEGIN IMMEDIATE");
    if (dbs.length > 0) {
      await copySqliteToPg(fresh, shadow);
      await verify(fresh, shadow);
    }
    for (const db of dbs) {
      db.exec(`CREATE TABLE IF NOT EXISTS ${MOVED_TO_POSTGRES} (switched_at TEXT NOT NULL)`);
      db.prepare(`INSERT INTO ${MOVED_TO_POSTGRES} (switched_at) VALUES (?)`).run(new Date().toISOString());
    }
    for (const db of dbs) db.exec("COMMIT");
  } catch (error) {
    for (const db of dbs) if (db.inTransaction) db.exec("ROLLBACK");
    throw error;
  }
  if (names(earlier).length > 0) await verify(earlier, shadow);
  await setMarkers(migrator, wanted, true);
}

export interface RollbackResult {
  /** Copied back from PostgreSQL and verified. */
  restored: SourceName[];
  /** File carried no marker: left untouched, only core.cutover cleared. */
  markerOnly: SourceName[];
}

/** Writes PostgreSQL back into the SQLite files. Back them up first (the CLI does). */
export async function rollbackToSqlite(sources: Sources, shadow: pg.ClientBase, migrator: pg.ClientBase): Promise<RollbackResult> {
  const wanted = names(sources);
  const switched = await switchedSources(migrator);
  const notSwitched = wanted.filter((name) => !switched.includes(name));
  if (notSwitched.length > 0) throw new Error(`Nicht auf PostgreSQL umgestellt: ${notSwitched.join(", ")}`);
  const logins = wanted.flatMap((name) => APP_LOGINS[name]);
  const { rows } = await migrator.query<{ usename: string }>(
    "SELECT DISTINCT usename FROM pg_stat_activity WHERE datname = current_database() AND usename = ANY($1) ORDER BY usename",
    [logins],
  );
  if (rows.length > 0) throw new Error(`Apps sind noch verbunden (${rows.map((r) => r.usename).join(", ")}): erst stoppen, sonst gehen ihre Schreibvorgänge verloren.`);

  const moved = pick(sources, wanted, true);
  const restored = names(moved);
  if (restored.length > 0) {
    await copyPgToSqlite(moved, shadow);
    await verify(moved, shadow);
    for (const name of restored) (moved[name] as Database.Database).exec(`DROP TABLE ${MOVED_TO_POSTGRES}`);
  }
  await setMarkers(migrator, wanted, false);
  return { restored, markerOnly: wanted.filter((name) => !restored.includes(name)) };
}
