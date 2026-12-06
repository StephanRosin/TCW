/**
 * Eigene Datenbank der Helferauswertung: die SQLite-Datei oder, mit DATABASE_URL, das
 * PostgreSQL-Schema helferpunkte. Sie läuft auf dem TrueNAS und teilt nichts mit
 * ic_teams.sqlite des Spielbetriebs (der liegt auf dem Mac Mini).
 * Teams und Teamzuordnung kommen per Abgleich von tcw.sterostxc.ch (abgleich.ts).
 */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import type { Kysely, Transaction } from "kysely";
import { assertNotMovedToPostgres, openPgKysely, sqliteKysely } from "@tcw/core";
import {
  STANDARD_REGELN,
  type AbgleichBericht,
  type HelferDaten,
  type HelferEvent,
  type HelferPerson,
  type HelferRegeln,
  type HelferTeam,
} from "@tcw/shared";
import type { HelferSchema } from "./db-types.js";

export type HelferDb = Kysely<HelferSchema>;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS einstellungen (schluessel TEXT PRIMARY KEY, wert TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, datum TEXT NOT NULL DEFAULT '',
  punkte REAL NOT NULL, sortierung INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS teams (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, einzel INTEGER NOT NULL, sortierung INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS personen (
  id INTEGER PRIMARY KEY, nachname TEXT NOT NULL, vorname TEXT NOT NULL,
  team_id INTEGER REFERENCES teams(id));
CREATE TABLE IF NOT EXISTS einsaetze (
  person_id INTEGER NOT NULL REFERENCES personen(id) ON DELETE CASCADE,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  PRIMARY KEY (person_id, event_id));
`;

/** Ergänzt eine Spalte idempotent, damit die bestehende Datenbank auf dem TrueNAS mitwächst. */
function ergaenzeSpalte(db: Database.Database, tabelle: string, spalte: string, definition: string): void {
  const spalten = db.prepare(`PRAGMA table_info(${tabelle})`).all() as Array<{ name: string }>;
  if (!spalten.some((s) => s.name === spalte)) db.exec(`ALTER TABLE ${tabelle} ADD COLUMN ${spalte} ${definition}`);
}

/**
 * Teamnamen sind nicht eindeutig: tcw.sterostxc.ch kann zwei Teams gleich benennen, die Identität ist
 * extern_id. Ältere Datenbanken haben noch UNIQUE auf teams.name; SQLite kann das nur per Neuaufbau entfernen.
 */
function entferneEindeutigeTeamnamen(db: Database.Database): void {
  const hatUnique = (db.prepare("PRAGMA index_list(teams)").all() as Array<{ origin: string }>).some((i) => i.origin === "u");
  if (!hatUnique) return;
  db.pragma("foreign_keys = OFF");
  db.transaction(() => {
    db.exec(`
      CREATE TABLE teams_neu (id INTEGER PRIMARY KEY, name TEXT NOT NULL, einzel INTEGER NOT NULL, sortierung INTEGER NOT NULL, extern_id INTEGER);
      INSERT INTO teams_neu (id, name, einzel, sortierung, extern_id) SELECT id, name, einzel, sortierung, extern_id FROM teams;
      DROP TABLE teams;
      ALTER TABLE teams_neu RENAME TO teams;`);
  })();
  db.pragma("foreign_keys = ON");
}

/** Raw SQLite handle with the schema brought up to date (also the source of the PostgreSQL copy). */
export function openHelferSqlite(filePath: string): Database.Database {
  if (filePath !== ":memory:") mkdirSync(dirname(filePath), { recursive: true });
  const db = new Database(filePath);
  assertNotMovedToPostgres(db, filePath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA_SQL);
  // Team- und Spieler-ID auf tcw.sterostxc.ch
  ergaenzeSpalte(db, "teams", "extern_id", "INTEGER");
  entferneEindeutigeTeamnamen(db);
  ergaenzeSpalte(db, "teams", "captain", "TEXT");
  ergaenzeSpalte(db, "personen", "spieler_id", "INTEGER");
  ergaenzeSpalte(db, "personen", "team_verloren", "INTEGER NOT NULL DEFAULT 0");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS teams_extern ON teams(extern_id); CREATE UNIQUE INDEX IF NOT EXISTS personen_spieler ON personen(spieler_id);");
  return db;
}

export interface HelferDbOptions {
  /** PostgreSQL connection; when set, the SQLite file is not touched. */
  databaseUrl?: string;
  filePath: string;
}

export function openHelferDb({ databaseUrl, filePath }: HelferDbOptions): HelferDb {
  // On PostgreSQL the schema comes from the migrations only.
  if (databaseUrl) return openPgKysely<HelferSchema>({ connectionString: databaseUrl, searchPath: ["helferpunkte"] });
  return sqliteKysely<HelferSchema>(openHelferSqlite(filePath));
}

/** Runs fn in a new transaction, or in the caller's (better-sqlite3 nested them as savepoints). */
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

export async function ladeDaten(db: HelferDb): Promise<HelferDaten> {
  const gespeicherteRegeln = await einstellung(db, "regeln");
  const regeln: HelferRegeln = gespeicherteRegeln ? (JSON.parse(gespeicherteRegeln) as HelferRegeln) : STANDARD_REGELN;
  const abgleich = await einstellung(db, "abgleich");
  const events: HelferEvent[] = await db.selectFrom("events").select(["id", "name", "datum", "punkte"]).orderBy("sortierung").orderBy("id").execute();
  const teams: HelferTeam[] = await db.selectFrom("teams").select(["id", "name", "einzel", "captain"]).orderBy("sortierung").orderBy("id").execute();
  // SQLite returned insertion (rowid) order, which PostgreSQL cannot reproduce; eventIds is only used as a set.
  const einsaetze = await db
    .selectFrom("einsaetze")
    .select(["person_id as personId", "event_id as eventId"])
    .orderBy("person_id")
    .orderBy("event_id")
    .execute();
  const zeilen = await db
    .selectFrom("personen")
    .select(["id", "nachname", "vorname", "team_id as teamId", "spieler_id as spielerId", "team_verloren as teamVerloren"])
    .orderBy("nachname")
    .orderBy("vorname")
    .orderBy("id")
    .execute();
  const personen = zeilen.map((person) => ({
    ...person,
    teamVerloren: person.teamVerloren === 1,
    eventIds: einsaetze.filter((e) => e.personId === person.id).map((e) => e.eventId),
  }));
  return {
    saison: (await einstellung(db, "saison")) ?? String(new Date().getFullYear()),
    regeln,
    events,
    teams,
    personen,
    abgleich: abgleich ? (JSON.parse(abgleich) as AbgleichBericht) : null,
  };
}

/**
 * Konfiguration ohne Personen. Events: Einträge ohne id sind neu, fehlende werden gelöscht.
 * Teams: nur die Einzelzahl ist änderbar; Namen und Bestand kommen aus dem Abgleich.
 */
export interface Konfiguration {
  saison: string;
  regeln: HelferRegeln;
  events: Array<Omit<HelferEvent, "id"> & { id?: number }>;
  teams: Array<{ id: number; einzel: number }>;
}

/** Fachlicher Fehler, den der Admin lesen soll (wird als 400 gemeldet). */
export class EingabeFehler extends Error {}

export async function speichereKonfiguration(db: HelferDb, konfig: Konfiguration): Promise<void> {
  await inTransaktion(db, async (trx) => {
    await setzeEinstellung(trx, "saison", konfig.saison);
    await setzeEinstellung(trx, "regeln", JSON.stringify(konfig.regeln));

    const behalteneEvents = konfig.events.filter((e) => e.id !== undefined).map((e) => e.id as number);
    // An empty NOT IN list is invalid SQL in PostgreSQL; without kept ids every event goes.
    await trx
      .deleteFrom("events")
      .$if(behalteneEvents.length > 0, (qb) => qb.where("id", "not in", behalteneEvents))
      .execute();
    for (const [index, event] of konfig.events.entries()) {
      const werte = { name: event.name, datum: event.datum, punkte: event.punkte, sortierung: index };
      if (event.id === undefined) await trx.insertInto("events").values(werte).execute();
      else await trx.updateTable("events").set(werte).where("id", "=", event.id).execute();
    }

    for (const team of konfig.teams) {
      const { numUpdatedRows } = await trx.updateTable("teams").set({ einzel: team.einzel }).where("id", "=", team.id).executeTakeFirst();
      if (Number(numUpdatedRows) === 0) {
        throw new EingabeFehler(`Team ${team.id} gibt es nicht mehr (neuer Abgleich). Seite neu laden.`);
      }
    }
  });
}

/** Was der Admin an einer Person ändern darf: Name und Einsätze, nicht das Team. */
export type PersonEingabe = Pick<HelferPerson, "nachname" | "vorname" | "eventIds">;

async function schreibeEinsaetze(trx: Transaction<HelferSchema>, personId: number, eventIds: number[]): Promise<void> {
  await trx.deleteFrom("einsaetze").where("person_id", "=", personId).execute();
  if (eventIds.length === 0) return;
  await trx
    .insertInto("einsaetze")
    .values(eventIds.map((eventId) => ({ person_id: personId, event_id: eventId })))
    .onConflict((oc) => oc.columns(["person_id", "event_id"]).doNothing())
    .execute();
}

export async function speicherePerson(db: HelferDb, id: number | null, person: PersonEingabe): Promise<number> {
  return inTransaktion(db, async (trx) => {
    let personId = id;
    if (personId === null) {
      ({ id: personId } = await trx
        .insertInto("personen")
        .values({ nachname: person.nachname, vorname: person.vorname })
        .returning("id")
        .executeTakeFirstOrThrow());
    } else {
      const { numUpdatedRows } = await trx
        .updateTable("personen")
        .set({ nachname: person.nachname, vorname: person.vorname })
        .where("id", "=", personId)
        .executeTakeFirst();
      if (Number(numUpdatedRows) === 0) throw new EingabeFehler(`Person ${personId} gibt es nicht mehr. Seite neu laden.`);
    }
    await schreibeEinsaetze(trx, personId, person.eventIds);
    return personId;
  });
}

export async function loeschePerson(db: HelferDb, id: number): Promise<boolean> {
  const { numDeletedRows } = await db.deleteFrom("personen").where("id", "=", id).executeTakeFirst();
  return Number(numDeletedRows) > 0;
}
