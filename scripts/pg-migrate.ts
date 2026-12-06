/**
 * Applies the PostgreSQL migrations (packages/db/migrations).
 * DATABASE_URL: connection of tcw_migrator.
 */
import pg from "pg";
import { migrate } from "@tcw/db";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL fehlt (Verbindung als tcw_migrator).");
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
try {
  await client.connect();
  const result = await migrate(client);
  console.log(`Migrationen: ${result.applied.length} angewendet (${result.applied.join(", ") || "-"}), ${result.skipped.length} schon vorhanden.`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await client.end();
}
