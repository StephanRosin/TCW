/**
 * Test databases for both dialects. Without TCW_TEST_PG_URL a fresh in-memory SQLite; with it a
 * fresh PostgreSQL database cloned from the migrated template (scripts/pg-test-template.ts), so
 * the same test file proves both backends:
 *
 *   npm test                                        # SQLite
 *   TCW_TEST_PG_URL=postgres://… npm test           # PostgreSQL
 */
import { randomBytes } from "node:crypto";
import type { Kysely } from "kysely";
import pg from "pg";
import { openDatabase } from "./connection.js";
import { openPgKysely, sqliteKysely, TCW_SEARCH_PATH, type TcwDb } from "./kysely.js";
import type { TcwSchema } from "./types.js";

export const TEST_TEMPLATE_DB = "tcw_test_template";

export interface TestDb<S> {
  db: Kysely<S>;
  close(): Promise<void>;
}

/** Fresh PostgreSQL database from the template, or undefined when no TCW_TEST_PG_URL is set. */
export async function openPgTestDb<S>(searchPath: readonly string[], role: string): Promise<TestDb<S> | undefined> {
  const adminUrl = process.env.TCW_TEST_PG_URL;
  if (!adminUrl) return undefined;
  const name = `tcw_t_${randomBytes(6).toString("hex")}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${name} TEMPLATE ${TEST_TEMPLATE_DB}`);
  } finally {
    await admin.end();
  }
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  // As the app's own login role: a grant the app lacks fails the test, not the cut-over.
  const db = openPgKysely<S>({ connectionString: url.toString(), searchPath, max: 2, role });
  return {
    db,
    async close() {
      await db.destroy();
      const cleanup = new pg.Client({ connectionString: adminUrl });
      await cleanup.connect();
      try {
        await cleanup.query(`DROP DATABASE ${name} WITH (FORCE)`);
      } finally {
        await cleanup.end();
      }
    },
  };
}

/** Fresh, empty Spielbetrieb/Waidcup database in the dialect chosen by the environment. */
export async function openTestDb(): Promise<TestDb<TcwSchema>> {
  const pgDb = await openPgTestDb<TcwSchema>(TCW_SEARCH_PATH, "tcw_admin");
  if (pgDb) return pgDb;
  const db: TcwDb = sqliteKysely(openDatabase({ filePath: ":memory:" }));
  return { db, close: () => db.destroy() };
}
