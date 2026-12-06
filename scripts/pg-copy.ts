/**
 * Shadow copy SQLite -> PostgreSQL with verification (Phase B1).
 *
 *   tsx scripts/pg-copy.ts [--ic <ic_teams.sqlite>] [--helfer <helfer.sqlite>] [--verify-only]
 *
 * DATABASE_URL: connection of tcw_shadow. Copies from a consistent snapshot (SQLite backup API)
 * of each given file, so the live apps can keep writing; copy and verification both use the
 * snapshot. Exits with 1 on any mismatch or error.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import Database from "better-sqlite3";
import pg from "pg";
import { copySqliteToPg, verifySqliteVsPg, type SourceName, type Sources } from "@tcw/db";

const { values } = parseArgs({
  options: { ic: { type: "string" }, helfer: { type: "string" }, "verify-only": { type: "boolean", default: false } },
});
const url = process.env.DATABASE_URL;
const files: Partial<Record<SourceName, string>> = { ic: values.ic, helfer: values.helfer };
if (!url || (!files.ic && !files.helfer)) {
  console.error("Aufruf: DATABASE_URL=… tsx scripts/pg-copy.ts [--ic <pfad>] [--helfer <pfad>] [--verify-only]");
  process.exit(1);
}

const tmp = mkdtempSync(join(tmpdir(), "tcw-pg-copy-"));
const sources: Sources = {};
const client = new pg.Client({ connectionString: url });
try {
  for (const [name, file] of Object.entries(files) as Array<[SourceName, string | undefined]>) {
    if (!file) continue;
    const live = new Database(file, { readonly: true, fileMustExist: true });
    const snapshot = join(tmp, `${name}.sqlite`);
    await live.backup(snapshot);
    live.close();
    sources[name] = new Database(snapshot, { readonly: true });
  }
  await client.connect();
  if (!values["verify-only"]) {
    const counts = await copySqliteToPg(sources, client);
    console.log(`Kopiert: ${Object.values(counts).reduce((a, b) => a + b, 0)} Zeilen in ${Object.keys(counts).length} Tabellen.`);
  }
  const checks = await verifySqliteVsPg(sources, client);
  const bad = checks.filter((check) => !check.ok);
  for (const check of bad) {
    console.error(`ABWEICHUNG ${check.target}: SQLite ${check.sourceRows} Zeilen, PostgreSQL ${check.targetRows}; erster Unterschied bei Schlüssel ${check.firstDifference ?? "?"}`);
  }
  console.log(`Prüfung: ${checks.length - bad.length}/${checks.length} Tabellen identisch.`);
  if (bad.length > 0) process.exitCode = 1;
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  for (const db of Object.values(sources)) db?.close();
  await client.end().catch(() => undefined);
  rmSync(tmp, { recursive: true, force: true });
}
