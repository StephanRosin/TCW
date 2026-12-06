/**
 * Cut-over SQLite <-> PostgreSQL (Phase B4), runbook in docs/platform/b4-cutover.md.
 *
 *   tsx scripts/pg-cutover.ts status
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
    await (command === "switch" ? switchToPostgres : rollbackToSqlite)(sources, shadow, migrator);
    console.log(`${command === "switch" ? "Umgestellt auf PostgreSQL" : "Zurück auf SQLite"}: ${Object.keys(sources).join(", ")} (kopiert und geprüft).`);
  }
  const switched = await switchedSources(migrator);
  console.log(`Auf PostgreSQL: ${switched.length > 0 ? switched.join(", ") : "keine Quelle"}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  for (const db of Object.values(sources)) db?.close();
  await shadow.end().catch(() => undefined);
  await migrator.end().catch(() => undefined);
}
