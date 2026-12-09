import { assertSwitchedToPostgres } from "@tcw/core";
import { gleicheAb } from "./abgleich.js";
import { openHelferDb } from "./db.js";
import { buildAdminApp, buildPublicApp } from "./app.js";

/** PostgreSQL (schema helferpunkte, login tcw_helfer). Never logged: it carries the password. */
const DATABASE_URL = process.env.DATABASE_URL?.trim() ?? "";
const HOST = process.env.HELFER_HOST ?? "0.0.0.0";
// `||` statt `??`: ein leer gesetzter Wert soll den Standard ergeben, nicht Port 0 (zufaellig).
const PUBLIC_PORT = Number(process.env.HELFER_PUBLIC_PORT?.trim() || 3108);
const ADMIN_PORT = Number(process.env.HELFER_ADMIN_PORT?.trim() || 3109);
/** Teams ändern sich selten; stündlich reicht, im Admin gibt es zusätzlich „Jetzt abgleichen“. */
const ABGLEICH_INTERVALL_MS = 60 * 60 * 1000;

try {
  const db = openHelferDb(DATABASE_URL);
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
  // Ein Fehler hier (etwa die Datenbank kurz weg) darf den Prozess nicht beenden; der naechste Lauf versucht es wieder.
  setInterval(() => {
    abgleichen().catch((error: unknown) => publicApp.log.error({ err: error }, "Stündlicher Abgleich fehlgeschlagen."));
  }, ABGLEICH_INTERVALL_MS);
  publicApp.log.info(`Helferauswertung: öffentlich ${PUBLIC_PORT}, Admin ${ADMIN_PORT}, DB PostgreSQL`);
} catch (error) {
  console.error(error);
  process.exit(1);
}
