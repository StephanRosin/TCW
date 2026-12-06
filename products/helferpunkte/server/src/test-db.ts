/** Fresh Helferpunkte test database (PostgreSQL from the template, as login tcw_helfer). */
import { openPgTestDb, type TestDb } from "@tcw/core/test-db";
import type { HelferSchema } from "./db-types.js";

export function openHelferTestDb(): Promise<TestDb<HelferSchema>> {
  return openPgTestDb<HelferSchema>(["helferpunkte"], "tcw_helfer");
}
