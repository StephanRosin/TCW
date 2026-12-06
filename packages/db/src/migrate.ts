/**
 * Applies the plain-SQL migrations in packages/db/migrations in file-name order.
 *
 * Each file runs in its own transaction and is recorded with its sha256 in
 * public.schema_migrations. An advisory lock keeps two runners from racing. A file that was
 * already applied and has changed since is a hard error: migrations are append-only.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type pg from "pg";

export const MIGRATIONS_DIR = join(import.meta.dirname, "../migrations");
const LOCK_KEY = 72_390_001;

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

export async function migrate(client: pg.ClientBase, dir = MIGRATIONS_DIR): Promise<MigrationResult> {
  const sqlFiles = readdirSync(dir).filter((name) => name.endsWith(".sql"));
  const misnamed = sqlFiles.filter((name) => !/^\d{4}_[a-z0-9_]+\.sql$/.test(name));
  if (misnamed.length > 0) throw new Error(`Migration files must be named NNNN_name.sql: ${misnamed.join(", ")}`);
  const files = sqlFiles.sort((a, b) => a.localeCompare(b));
  const result: MigrationResult = { applied: [], skipped: [] };

  await client.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS public.schema_migrations (
      name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Map(
      (await client.query<{ name: string; sha256: string }>("SELECT name, sha256 FROM public.schema_migrations"))
        .rows.map((row) => [row.name, row.sha256]),
    );

    for (const name of files) {
      const sql = readFileSync(join(dir, name), "utf8");
      const hash = sha256(sql);
      const known = done.get(name);
      if (known !== undefined) {
        if (known !== hash) throw new Error(`Migration ${name} changed after it was applied`);
        result.skipped.push(name);
        continue;
      }
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO public.schema_migrations (name, sha256) VALUES ($1, $2)", [name, hash]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${name} failed: ${(error as Error).message}`, { cause: error });
      }
      result.applied.push(name);
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]);
  }
  return result;
}
