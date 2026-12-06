/**
 * Eigene SQLite-Datei der Helferauswertung. Sie läuft auf dem TrueNAS und teilt
 * nichts mit ic_teams.sqlite des Spielbetriebs (der liegt auf dem Mac Mini).
 * Teams und Teamzuordnung kommen per Abgleich von tcw.sterostxc.ch (abgleich.ts).
 */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import {
  STANDARD_REGELN,
  type AbgleichBericht,
  type HelferDaten,
  type HelferEvent,
  type HelferPerson,
  type HelferRegeln,
  type HelferTeam,
} from "@tcw/shared";

export type HelferDb = Database.Database;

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
function ergaenzeSpalte(db: HelferDb, tabelle: string, spalte: string, definition: string): void {
  const spalten = db.prepare(`PRAGMA table_info(${tabelle})`).all() as Array<{ name: string }>;
  if (!spalten.some((s) => s.name === spalte)) db.exec(`ALTER TABLE ${tabelle} ADD COLUMN ${spalte} ${definition}`);
}

/**
 * Teamnamen sind nicht eindeutig: tcw.sterostxc.ch kann zwei Teams gleich benennen, die Identität ist
 * extern_id. Ältere Datenbanken haben noch UNIQUE auf teams.name; SQLite kann das nur per Neuaufbau entfernen.
 */
function entferneEindeutigeTeamnamen(db: HelferDb): void {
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

export function openHelferDb(filePath: string): HelferDb {
  if (filePath !== ":memory:") mkdirSync(dirname(filePath), { recursive: true });
  const db = new Database(filePath);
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

function einstellung(db: HelferDb, schluessel: string): string | undefined {
  const row = db.prepare("SELECT wert FROM einstellungen WHERE schluessel = ?").get(schluessel) as { wert: string } | undefined;
  return row?.wert;
}

export function setzeEinstellung(db: HelferDb, schluessel: string, wert: string): void {
  db.prepare("INSERT INTO einstellungen (schluessel, wert) VALUES (?, ?) ON CONFLICT(schluessel) DO UPDATE SET wert = excluded.wert").run(schluessel, wert);
}

export function ladeDaten(db: HelferDb): HelferDaten {
  const gespeicherteRegeln = einstellung(db, "regeln");
  const regeln: HelferRegeln = gespeicherteRegeln ? (JSON.parse(gespeicherteRegeln) as HelferRegeln) : STANDARD_REGELN;
  const abgleich = einstellung(db, "abgleich");
  const events = db.prepare("SELECT id, name, datum, punkte FROM events ORDER BY sortierung, id").all() as HelferEvent[];
  const teams = db.prepare("SELECT id, name, einzel, captain FROM teams ORDER BY sortierung, id").all() as HelferTeam[];
  const einsaetze = db.prepare("SELECT person_id AS personId, event_id AS eventId FROM einsaetze").all() as Array<{
    personId: number;
    eventId: number;
  }>;
  const zeilen = db
    .prepare(
      `SELECT id, nachname, vorname, team_id AS teamId, spieler_id AS spielerId, team_verloren AS teamVerloren
       FROM personen ORDER BY nachname, vorname`,
    )
    .all() as Array<Omit<HelferPerson, "eventIds" | "teamVerloren"> & { teamVerloren: number }>;
  const personen = zeilen.map((person) => ({
    ...person,
    teamVerloren: person.teamVerloren === 1,
    eventIds: einsaetze.filter((e) => e.personId === person.id).map((e) => e.eventId),
  }));
  return {
    saison: einstellung(db, "saison") ?? String(new Date().getFullYear()),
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

export function speichereKonfiguration(db: HelferDb, konfig: Konfiguration): void {
  db.transaction(() => {
    setzeEinstellung(db, "saison", konfig.saison);
    setzeEinstellung(db, "regeln", JSON.stringify(konfig.regeln));

    const behalteneEvents = konfig.events.filter((e) => e.id !== undefined).map((e) => e.id as number);
    db.prepare(`DELETE FROM events WHERE id NOT IN (SELECT value FROM json_each(?))`).run(JSON.stringify(behalteneEvents));
    konfig.events.forEach((event, index) => {
      if (event.id === undefined) {
        db.prepare("INSERT INTO events (name, datum, punkte, sortierung) VALUES (?, ?, ?, ?)").run(event.name, event.datum, event.punkte, index);
      } else {
        db.prepare("UPDATE events SET name = ?, datum = ?, punkte = ?, sortierung = ? WHERE id = ?").run(event.name, event.datum, event.punkte, index, event.id);
      }
    });

    const einzelSetzen = db.prepare("UPDATE teams SET einzel = ? WHERE id = ?");
    for (const team of konfig.teams) {
      if (einzelSetzen.run(team.einzel, team.id).changes === 0) {
        throw new EingabeFehler(`Team ${team.id} gibt es nicht mehr (neuer Abgleich). Seite neu laden.`);
      }
    }
  })();
}

/** Was der Admin an einer Person ändern darf: Name und Einsätze, nicht das Team. */
export type PersonEingabe = Pick<HelferPerson, "nachname" | "vorname" | "eventIds">;

function schreibeEinsaetze(db: HelferDb, personId: number, eventIds: number[]): void {
  db.prepare("DELETE FROM einsaetze WHERE person_id = ?").run(personId);
  const einfuegen = db.prepare("INSERT OR IGNORE INTO einsaetze (person_id, event_id) VALUES (?, ?)");
  for (const eventId of eventIds) einfuegen.run(personId, eventId);
}

export function speicherePerson(db: HelferDb, id: number | null, person: PersonEingabe): number {
  return db.transaction(() => {
    let personId = id;
    if (personId === null) {
      personId = Number(db.prepare("INSERT INTO personen (nachname, vorname) VALUES (?, ?)").run(person.nachname, person.vorname).lastInsertRowid);
    } else {
      const geaendert = db.prepare("UPDATE personen SET nachname = ?, vorname = ? WHERE id = ?").run(person.nachname, person.vorname, personId).changes;
      if (geaendert === 0) throw new EingabeFehler(`Person ${personId} gibt es nicht mehr. Seite neu laden.`);
    }
    schreibeEinsaetze(db, personId, person.eventIds);
    return personId;
  })();
}

export function loeschePerson(db: HelferDb, id: number): boolean {
  return db.prepare("DELETE FROM personen WHERE id = ?").run(id).changes > 0;
}
