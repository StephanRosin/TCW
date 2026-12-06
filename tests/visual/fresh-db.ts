/**
 * Fresh copy of the local source database for one visual run: the writing servers (admin, Waidcup,
 * Helferpunkte sync) must not change the source between runs. Local throwaway server only.
 */
import pg from "pg";

const url = process.env.VISUAL_PG_URL;
const source = process.env.VISUAL_PG_SOURCE ?? "tcw_visual_source";
if (!url) throw new Error("VISUAL_PG_URL fehlt (Superuser auf dem lokalen Wegwerf-PostgreSQL)");
if (!/^[a-z_]+$/.test(source)) throw new Error(`ungültiger Quellname: ${source}`);
const admin = new pg.Client({ connectionString: url });
await admin.connect();
try {
  // Check first: dropping tcw_visual and then failing on a missing source leaves nothing to start on.
  const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [source]);
  if (!rowCount) throw new Error(`Quelldatenbank ${source} fehlt: erst einen Live-Dump dorthin einspielen (siehe playwright.config.ts)`);
  await admin.query("DROP DATABASE IF EXISTS tcw_visual WITH (FORCE)");
  await admin.query(`CREATE DATABASE tcw_visual TEMPLATE ${source}`);
} finally {
  await admin.end();
}
