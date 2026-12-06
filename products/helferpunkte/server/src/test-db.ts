/** Fresh Helferpunkte test database: in-memory SQLite, or PostgreSQL from the template with TCW_TEST_PG_URL. */
import { openPgTestDb, type TestDb } from "@tcw/core/test-db";
import type { HelferSchema } from "./db-types.js";
import { openHelferDb } from "./db.js";

/** sqliteFile: on SQLite open this file (e.g. an old schema to upgrade) instead of :memory:. */
export async function openHelferTestDb(sqliteFile = ":memory:"): Promise<TestDb<HelferSchema>> {
  const pgDb = await openPgTestDb<HelferSchema>(["helferpunkte"], "tcw_helfer");
  if (pgDb) return pgDb;
  const db = openHelferDb({ filePath: sqliteFile });
  return { db, close: () => db.destroy() };
}
