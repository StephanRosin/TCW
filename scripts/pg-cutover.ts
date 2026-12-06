/**
 * Cut-over SQLite <-> PostgreSQL (Phase B4), runbook in docs/platform/b4-cutover.md.
 *
 *   tsx scripts/pg-cutover.ts status            (with DATABASE_URL: also checks the app login)
 *   tsx scripts/pg-cutover.ts switch   [--ic <ic_teams.sqlite>] [--helfer <helfer.sqlite>]
 *   tsx scripts/pg-cutover.ts rollback [--ic <ic_teams.sqlite>] [--helfer <helfer.sqlite>]
 *
 * TCW_PG_SHADOW_URL (tcw_shadow) and TCW_PG_MIGRATOR_URL (tcw_migrator). The apps of the given
 * sources must be stopped. Each SQLite file is backed up next to itself first.
 */
import { parseArgs } from "node:util";
import Database from "better-sqlite3";
import pg from "pg";
import { rollbackToSqlite, switchedSources, switchToPostgres, type SourceName, type Sources } from "@tcw/db";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { ic: { type: "string" }, helfer: { type: "string" } },
});
const command = positionals[0];
const shadowUrl = process.env.TCW_PG_SHADOW_URL;
const migratorUrl = process.env.TCW_PG_MIGRATOR_URL;
/** status only: the app's future DATABASE_URL (from its env file), checked as preflight before the switch. */
const appUrl = process.env.DATABASE_URL;
const files: Partial<Record<SourceName, string>> = { ic: values.ic, helfer: values.helfer };
const needsFiles = command === "switch" || command === "rollback";
if (!shadowUrl || !migratorUrl || !["status", "switch", "rollback"].includes(command ?? "") || (needsFiles && !files.ic && !files.helfer)) {
  console.error("Aufruf: TCW_PG_SHADOW_URL=… TCW_PG_MIGRATOR_URL=… tsx scripts/pg-cutover.ts status|switch|rollback [--ic <pfad>] [--helfer <pfad>]");
  process.exit(1);
}

const shadow = new pg.Client({ connectionString: shadowUrl });
const migrator = new pg.Client({ connectionString: migratorUrl });
const sources: Sources = {};
try {
  await shadow.connect();
  await migrator.connect();
  if (needsFiles) {
    const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
    for (const [name, file] of Object.entries(files) as Array<[SourceName, string | undefined]>) {
      if (!file) continue;
      // Raw handle: the apps' open functions refuse a switched file on purpose.
      const db = new Database(file, { fileMustExist: true });
      sources[name] = db;
      const backup = `${file}.vor-${command}-${stamp}`;
      await db.backup(backup);
      console.log(`Sicherung: ${backup}`);
    }
    if (command === "switch") {
      await switchToPostgres(sources, shadow, migrator);
      console.log(`Umgestellt auf PostgreSQL: ${Object.keys(sources).join(", ")} (kopiert und geprüft).`);
    } else {
      const result = await rollbackToSqlite(sources, shadow, migrator);
      if (result.restored.length > 0) console.log(`Zurück auf SQLite: ${result.restored.join(", ")} (kopiert und geprüft).`);
      if (result.markerOnly.length > 0) {
        console.log(`Nur Markierung entfernt (Datei ohne moved_to_postgres, nicht überschrieben): ${result.markerOnly.join(", ")}`);
      }
    }
  }
  const switched = await switchedSources(migrator);
  console.log(`Auf PostgreSQL: ${switched.length > 0 ? switched.join(", ") : "keine Quelle"}`);
  if (command === "status" && appUrl) {
    // Preflight: the app's own login (its future DATABASE_URL) reaches the database and the marker.
    const app = new pg.Client({ connectionString: appUrl });
    await app.connect();
    try {
      const { rows } = await app.query<{ u: string }>("SELECT current_user AS u, (SELECT count(*) FROM core.cutover) AS n");
      console.log(`App-Login erreichbar: ${rows[0]?.u}`);
    } finally {
      await app.end();
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  for (const db of Object.values(sources)) db?.close();
  await shadow.end().catch(() => undefined);
  await migrator.end().catch(() => undefined);
}
