/**
 * Backfill des Spieler-Registers aus den Bestandstabellen (einmalig, idempotent):
 *   npm run backfill:player-registry
 */
import { backfillPlayerRegistry, loadConfig, openTcwDb } from "@tcw/core";

const config = loadConfig();
const db = openTcwDb({ databaseUrl: config.databaseUrl, filePath: config.dbFilePath });
const { total } = await backfillPlayerRegistry(db);
await db.destroy();
console.log(`Spieler-Register befüllt: ${total} Einträge.`);
