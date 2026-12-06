import { resolve } from "node:path";
import { assertSwitchedToPostgres } from "@tcw/core";
import { gleicheAb } from "./abgleich.js";
import { openHelferDb } from "./db.js";
import { buildAdminApp, buildPublicApp } from "./app.js";

const DB_PATH = process.env.HELFER_DB_PATH ?? resolve(import.meta.dirname, "../../../../data/helfer.sqlite");
/** PostgreSQL (schema helferpunkte); empty = the SQLite file. Never logged: it carries the password. */
const DATABASE_URL = process.env.DATABASE_URL?.trim() ?? "";
const HOST = process.env.HELFER_HOST ?? "0.0.0.0";
const PUBLIC_PORT = Number(process.env.HELFER_PUBLIC_PORT ?? 3108);
const ADMIN_PORT = Number(process.env.HELFER_ADMIN_PORT ?? 3109);
/** Teams ändern sich selten; stündlich reicht, im Admin gibt es zusätzlich „Jetzt abgleichen“. */
const ABGLEICH_INTERVALL_MS = 60 * 60 * 1000;

try {
  const db = openHelferDb({ databaseUrl: DATABASE_URL, filePath: DB_PATH });
  await assertSwitchedToPostgres(db, "helfer");
  const publicApp = await buildPublicApp(db);
  const adminApp = await buildAdminApp(db);
  await publicApp.listen({ host: HOST, port: PUBLIC_PORT });
  await adminApp.listen({ host: HOST, port: ADMIN_PORT });
  const abgleichen = async () => {
    const bericht = await gleicheAb(db);
    if (bericht.fehler) publicApp.log.error(bericht.fehler);
    else publicApp.log.info(`Abgleich: ${bericht.teams} Teams, ${bericht.spieler} Spieler, ${bericht.neuAngelegt.length} neu`);
  };
  await abgleichen();
  setInterval(() => void abgleichen(), ABGLEICH_INTERVALL_MS);
  publicApp.log.info(`Helferauswertung: öffentlich ${PUBLIC_PORT}, Admin ${ADMIN_PORT}, DB ${DATABASE_URL ? "PostgreSQL" : DB_PATH}`);
} catch (error) {
  console.error(error);
  process.exit(1);
}
