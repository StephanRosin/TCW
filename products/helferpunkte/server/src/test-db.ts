/** Fresh Helferpunkte test database (PostgreSQL from the template, as login tcw_helfer, the app's search path). */
import { openPgTestDb, type TestDb } from "@tcw/core/test-db";
import { HELFER_SEARCH_PATH } from "./db.js";
import type { HelferSchema } from "./db-types.js";

export function openHelferTestDb(): Promise<TestDb<HelferSchema>> {
  return openPgTestDb<HelferSchema>(HELFER_SEARCH_PATH, "tcw_helfer");
}
