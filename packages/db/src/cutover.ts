/**
 * Cut-over of a source from SQLite to PostgreSQL and back (Phase B4). Both directions are
 * idempotent: a failed run can simply be repeated.
 *
 * switch:   copy SQLite -> PostgreSQL, verify, mark the SQLite file as moved (the apps refuse to
 *           open it), then mark the source in core.cutover (the shadow copy refuses from then on).
 * rollback: copy PostgreSQL -> SQLite, verify, unmark the SQLite file, then unmark core.cutover.
 *
 * shadow: connection of tcw_shadow (copies). migrator: connection of tcw_migrator (owner of the
 * marker table). The apps must be stopped; rollback checks that no app login is connected.
 */
import type Database from "better-sqlite3";
import type pg from "pg";
import { copyPgToSqlite, copySqliteToPg, CUTOVER_LOCK, MOVED_TO_POSTGRES, verifySqliteVsPg, type SourceName, type Sources } from "./sqlite-copy.js";

/** Login roles of the apps that write each source. */
const APP_LOGINS: Record<SourceName, string[]> = {
  ic: ["tcw_public", "tcw_admin", "tcw_waidcup"],
  helfer: ["tcw_helfer"],
};

function names(sources: Sources): SourceName[] {
  return (Object.keys(sources) as SourceName[]).filter((name) => sources[name] !== undefined).sort();
}

export async function switchedSources(client: pg.ClientBase): Promise<SourceName[]> {
  const { rows } = await client.query<{ source: SourceName }>("SELECT source FROM core.cutover ORDER BY source");
  return rows.map((row) => row.source);
}

async function verify(sources: Sources, client: pg.ClientBase): Promise<void> {
  const bad = (await verifySqliteVsPg(sources, client)).filter((check) => !check.ok);
  if (bad.length > 0) {
    throw new Error(`Prüfung fehlgeschlagen: ${bad.map((c) => `${c.target} (SQLite ${c.sourceRows}, PostgreSQL ${c.targetRows})`).join(", ")}`);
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

/** The SQLite handles must be writable and belong to the stopped apps' live files. */
export async function switchToPostgres(sources: Sources, shadow: pg.ClientBase, migrator: pg.ClientBase): Promise<void> {
  const wanted = names(sources);
  const already = (await switchedSources(migrator)).filter((name) => wanted.includes(name));
  if (already.length > 0) throw new Error(`Schon auf PostgreSQL: ${already.join(", ")}`);
  const dbs = wanted.map((name) => sources[name] as Database.Database);
  // Holds the SQLite write lock from copy to marker: an app that still runs cannot slip a write in.
  for (const db of dbs) db.exec("BEGIN IMMEDIATE");
  try {
    await copySqliteToPg(sources, shadow);
    await verify(sources, shadow);
    for (const db of dbs) {
      db.exec(`CREATE TABLE IF NOT EXISTS ${MOVED_TO_POSTGRES} (switched_at TEXT NOT NULL)`);
      db.prepare(`INSERT INTO ${MOVED_TO_POSTGRES} (switched_at) VALUES (?)`).run(new Date().toISOString());
    }
    for (const db of dbs) db.exec("COMMIT");
  } catch (error) {
    for (const db of dbs) if (db.inTransaction) db.exec("ROLLBACK");
    throw error;
  }
  await setMarkers(migrator, wanted, true);
}

/** Writes PostgreSQL back into the SQLite files. Back them up first (the CLI does). */
export async function rollbackToSqlite(sources: Sources, shadow: pg.ClientBase, migrator: pg.ClientBase): Promise<void> {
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

  await copyPgToSqlite(sources, shadow);
  await verify(sources, shadow);
  for (const name of wanted) (sources[name] as Database.Database).exec(`DROP TABLE IF EXISTS ${MOVED_TO_POSTGRES}`);
  await setMarkers(migrator, wanted, false);
}
