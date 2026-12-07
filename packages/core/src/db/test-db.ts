/**
 * Test databases: a fresh PostgreSQL database per test, cloned from the migrated template
 * (scripts/pg-test-template.ts). TCW_TEST_PG_URL must point to a superuser connection on a
 * throwaway server; without it the tests fail instead of skipping.
 *
 *   TCW_TEST_PG_URL=postgres://… npm test
 */
import { randomBytes } from "node:crypto";
import type { Kysely } from "kysely";
import pg from "pg";
import { openPgKysely, TCW_SEARCH_PATH } from "./kysely.js";
import type { TcwSchema } from "./types.js";

export const TEST_TEMPLATE_DB = "tcw_test_template";

export interface TestDb<S> {
  db: Kysely<S>;
  /** Superuser URL of this throwaway database: tests open it again as another role. */
  url: string;
  close(): Promise<void>;
}

/** Fresh PostgreSQL database from the template, used as the given app role. */
export async function openPgTestDb<S>(searchPath: readonly string[], role: string, max = 2): Promise<TestDb<S>> {
  const adminUrl = process.env.TCW_TEST_PG_URL;
  if (!adminUrl) throw new Error("TCW_TEST_PG_URL fehlt: die Tests brauchen einen Wegwerf-PostgreSQL (siehe README).");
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
  const db = openPgKysely<S>({ connectionString: url.toString(), searchPath, max, role });
  return {
    db,
    url: url.toString(),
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

/** Fresh, empty Spielbetrieb/Waidcup database as the admin app's login; `max` > 2 for race tests. */
export function openTestDb(max = 2): Promise<TestDb<TcwSchema>> {
  return openPgTestDb<TcwSchema>(TCW_SEARCH_PATH, "tcw_admin", max);
}

/** Tests: a person with one assignment in the current season (the migrations seed 2027); returns both ids. */
export async function addRosterPlayer(
  db: Kysely<TcwSchema>,
  player: { name: string; team_id: number; registry_id?: number | null; captain_status?: number; season?: number },
): Promise<{ personId: number; assignmentId: number }> {
  const { id: personId } = await db.insertInto("person")
    .values({ name: player.name, registry_id: player.registry_id ?? null }).returning("id").executeTakeFirstOrThrow();
  const { id: assignmentId } = await db.insertInto("team_assignment")
    .values({ person_id: personId, team_id: player.team_id, season: player.season ?? 2027, captain_status: player.captain_status ?? 0, is_primary: true })
    .returning("id").executeTakeFirstOrThrow();
  return { personId, assignmentId };
}
