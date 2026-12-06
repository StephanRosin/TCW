/**
 * (Re)creates the migrated template database for the PostgreSQL test run (B3).
 *
 *   TCW_TEST_PG_URL=postgres://postgres:…@127.0.0.1:55434/postgres tsx scripts/pg-test-template.ts
 *
 * Needs a superuser connection on a throwaway server — never point it at the live database.
 */
import pg from "pg";
import { migrate } from "@tcw/db";
import { TEST_TEMPLATE_DB } from "../packages/core/src/db/test-db.js";

const adminUrl = process.env.TCW_TEST_PG_URL;
if (!adminUrl) throw new Error("TCW_TEST_PG_URL fehlt");

const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();
try {
  await admin.query(`DROP DATABASE IF EXISTS ${TEST_TEMPLATE_DB} WITH (FORCE)`);
  for (const role of ["tcw_reader", "tcw_writer", "tcw_migrator", "tcw_shadow"]) {
    const { rowCount } = await admin.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role]);
    if (!rowCount) await admin.query(`CREATE ROLE ${role} NOLOGIN`);
  }
  await admin.query(`CREATE DATABASE ${TEST_TEMPLATE_DB} TEMPLATE template0 ENCODING 'UTF8' LOCALE 'C'`);
} finally {
  await admin.end();
}
const url = new URL(adminUrl);
url.pathname = `/${TEST_TEMPLATE_DB}`;
const client = new pg.Client({ connectionString: url.toString() });
await client.connect();
try {
  const result = await migrate(client);
  console.log(`${TEST_TEMPLATE_DB}: ${result.applied.length} Migrationen angewendet.`);
} finally {
  await client.end();
}
