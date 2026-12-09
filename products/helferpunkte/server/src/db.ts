/**
 * Datenbank der Helferauswertung (Login tcw_helfer). Eigenes Schema helferpunkte: Saison, Regeln, Teams
 * (per Abgleich von tcw.sterostxc.ch, abgleich.ts). Anlässe, Einsätze und Kader liest sie seit C8b aus
 * den Helferdaten (Schemas helfer und core, nur die Spalten aus Migration 0016).
 */
import type { Kysely, Transaction } from "kysely";
import { helferDatenFromCore, openPgKysely, type TcwDb } from "@tcw/core";
import { STANDARD_REGELN, type AbgleichBericht, type HelferDaten, type HelferRegeln, type HelferTeam } from "@tcw/shared";
import type { HelferSchema } from "./db-types.js";

export type HelferDb = Kysely<HelferSchema>;

/** Search path: the own schema plus the helper data it reads (no table name occurs twice). */
export const HELFER_SEARCH_PATH = ["helferpunkte", "core", "helfer"] as const;

/** Database of the Helferauswertung, created by the migrations only. */
export function openHelferDb(databaseUrl: string): HelferDb {
  if (!databaseUrl) throw new Error("DATABASE_URL fehlt: die Helferauswertung läuft nur auf PostgreSQL.");
  return openPgKysely<HelferSchema>({ connectionString: databaseUrl, searchPath: [...HELFER_SEARCH_PATH] });
}

/** Runs fn in a new transaction, or in the caller's. */
function inTransaktion<T>(db: HelferDb, fn: (trx: Transaction<HelferSchema>) => Promise<T>): Promise<T> {
  return db.isTransaction ? fn(db as Transaction<HelferSchema>) : db.transaction().execute(fn);
}

async function einstellung(db: HelferDb, schluessel: string): Promise<string | undefined> {
  const row = await db.selectFrom("einstellungen").select("wert").where("schluessel", "=", schluessel).executeTakeFirst();
  return row?.wert;
}

export async function setzeEinstellung(db: HelferDb, schluessel: string, wert: string): Promise<void> {
  await db
    .insertInto("einstellungen")
    .values({ schluessel, wert })
    .onConflict((oc) => oc.column("schluessel").doUpdateSet((eb) => ({ wert: eb.ref("excluded.wert") })))
    .execute();
}

/** `now` trennt für die Prognose künftige von vergangenen Anmeldungen. */
export async function ladeDaten(db: HelferDb, now = new Date()): Promise<HelferDaten> {
  const gespeicherteRegeln = await einstellung(db, "regeln");
  const regeln: HelferRegeln = gespeicherteRegeln ? (JSON.parse(gespeicherteRegeln) as HelferRegeln) : STANDARD_REGELN;
  const abgleich = await einstellung(db, "abgleich");
  const saison = (await einstellung(db, "saison")) ?? String(new Date().getFullYear());
  const zeilen = await db.selectFrom("teams").select(["id", "name", "einzel", "captain", "extern_id"]).orderBy("sortierung").orderBy("id").execute();
  const teams: HelferTeam[] = zeilen.map(({ extern_id: _, ...team }) => team);
  const externZuTeam = new Map(zeilen.filter((t) => t.extern_id !== null).map((t) => [t.extern_id!, t.id]));
  const jahr = /^\d{4}$/.test(saison) ? Number(saison) : null;
  const basis = { saison, regeln, teams };
  // Same database, other schemas: the helper data is typed by @tcw/core.
  const daten = jahr === null ? { ...basis, events: [], personen: [], abgleich: null } : await helferDatenFromCore(db as unknown as TcwDb, jahr, basis, externZuTeam, now);
  return { ...daten, abgleich: abgleich ? (JSON.parse(abgleich) as AbgleichBericht) : null };
}

/**
 * Saison, Regeln und Einzel je Team. Anlässe, Punkte und Einsätze pflegt der TCW-Admin (Helfer);
 * Teamnamen und Bestand kommen aus dem Abgleich.
 */
export interface Konfiguration {
  saison: string;
  regeln: HelferRegeln;
  teams: Array<{ id: number; einzel: number }>;
}

/** Fachlicher Fehler, den der Admin lesen soll (wird als 400 gemeldet). */
export class EingabeFehler extends Error {}

export async function speichereKonfiguration(db: HelferDb, konfig: Konfiguration): Promise<void> {
  await inTransaktion(db, async (trx) => {
    await setzeEinstellung(trx, "saison", konfig.saison);
    await setzeEinstellung(trx, "regeln", JSON.stringify(konfig.regeln));


    for (const team of konfig.teams) {
      const { numUpdatedRows } = await trx.updateTable("teams").set({ einzel: team.einzel }).where("id", "=", team.id).executeTakeFirst();
      if (Number(numUpdatedRows) === 0) {
        throw new EingabeFehler(`Team ${team.id} gibt es nicht mehr (neuer Abgleich). Seite neu laden.`);
      }
    }
  });
}
