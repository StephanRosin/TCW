/**
 * Eigene Datenbank der Helferauswertung: das PostgreSQL-Schema helferpunkte (Login tcw_helfer).
 * Sie läuft auf dem TrueNAS und liest keine Tabellen des Spielbetriebs.
 * Teams und Teamzuordnung kommen per Abgleich von tcw.sterostxc.ch (abgleich.ts).
 */
import type { Kysely, Transaction } from "kysely";
import { openPgKysely } from "@tcw/core";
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

/** Database of the Helferauswertung: schema helferpunkte, created by the migrations only. */
export function openHelferDb(databaseUrl: string): HelferDb {
  if (!databaseUrl) throw new Error("DATABASE_URL fehlt: die Helferauswertung läuft nur auf PostgreSQL.");
  return openPgKysely<HelferSchema>({ connectionString: databaseUrl, searchPath: ["helferpunkte"] });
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

export async function ladeDaten(db: HelferDb): Promise<HelferDaten> {
  const gespeicherteRegeln = await einstellung(db, "regeln");
  const regeln: HelferRegeln = gespeicherteRegeln ? (JSON.parse(gespeicherteRegeln) as HelferRegeln) : STANDARD_REGELN;
  const abgleich = await einstellung(db, "abgleich");
  const events: HelferEvent[] = await db.selectFrom("events").select(["id", "name", "datum", "punkte"]).orderBy("sortierung").orderBy("id").execute();
  const teams: HelferTeam[] = await db.selectFrom("teams").select(["id", "name", "einzel", "captain"]).orderBy("sortierung").orderBy("id").execute();
  // Stable order (the SQLite era returned insertion order, which PostgreSQL cannot reproduce); eventIds is only used as a set.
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
