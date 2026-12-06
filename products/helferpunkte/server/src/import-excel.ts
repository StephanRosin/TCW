/**
 * Erstimport aus der Excel-Auswertung („Helfereinsätze 2026 – Auswertung.xlsx“, Blatt „Helfer“)
 * in die Helfer-Datenbank: Personen, Events und Einsätze. Teams und Teamzuordnung setzt danach
 * der Abgleich mit tcw.sterostxc.ch (läuft beim Serverstart); die IC-Spalten des Excels zählen nicht.
 *
 *   npm -w @tcw/helfer-server run import -- <datei.xlsx> <saison> [--ersetzen]
 *
 * Die Excel-Datei enthält Namen und gehört nicht ins Repository.
 */
import { resolve } from "node:path";
import readXlsxFile from "read-excel-file/node";
import { STANDARD_REGELN } from "@tcw/shared";
import { ladeDaten, openHelferDb, speichereKonfiguration, speicherePerson } from "./db.js";

const DB_PATH = process.env.HELFER_DB_PATH ?? resolve(import.meta.dirname, "../../../../data/helfer.sqlite");
const BLATT = "Helfer";

/** Punkte je Event aus „Berechnung Helfereinsätze.xlsx“, Blatt „Punktemodell“. */
const PUNKTE_JE_EVENT: Record<string, number> = {
  Opening: 1,
  "Green Day 1": 1.5,
  "Green Day 2": 1.5,
  "Green Day 3": 1.5,
  "Club-Fest": 1.5,
  "Waidcup Next-Gen": 1.5,
  Waidcup: 2,
  "Junioren-CM": 1.5,
  Closing: 1,
};

/** „Opening (4.4.)“ → { name: "Opening", datum: "4.4." } */
function eventAusKopf(kopf: string): { name: string; datum: string } {
  const treffer = /^(.*?)\s*\((.*)\)\s*$/.exec(kopf.trim());
  return treffer ? { name: treffer[1]!, datum: treffer[2]! } : { name: kopf.trim(), datum: "" };
}

async function main(): Promise<void> {
  const [datei, saison] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  if (!datei || !saison) throw new Error("Aufruf: import -- <datei.xlsx> <saison> [--ersetzen]");

  const blaetter = await readXlsxFile(datei);
  const zeilen = blaetter.find((b) => b.sheet === BLATT)?.data;
  if (!zeilen) throw new Error(`Blatt „${BLATT}“ fehlt in ${datei}.`);
  const kopf = zeilen[0]!.map((zelle) => String(zelle ?? ""));
  const spalte = (name: string): number => {
    const index = kopf.indexOf(name);
    if (index < 0) throw new Error(`Spalte „${name}“ fehlt im Blatt „${BLATT}“.`);
    return index;
  };
  const [nachnameSp, vornameSp, rolleSp, anzahlSp] = ["Nachname", "Vorname", "Rolle", "Anz. Events"].map(spalte);
  // Die Event-Spalten stehen zwischen „Rolle“ und „Anz. Events“.
  const eventSpalten = kopf.slice(rolleSp! + 1, anzahlSp).map((k, i) => ({ index: rolleSp! + 1 + i, ...eventAusKopf(k) }));
  for (const event of eventSpalten) {
    if (PUNKTE_JE_EVENT[event.name] === undefined) throw new Error(`Unbekanntes Event „${event.name}“: Punkte in PUNKTE_JE_EVENT ergänzen.`);
  }

  const personenZeilen = zeilen.slice(1).filter((z) => z[nachnameSp!] || z[vornameSp!]);

  const db = openHelferDb(DB_PATH);
  if (ladeDaten(db).personen.length > 0 && !process.argv.includes("--ersetzen")) {
    throw new Error(`${DB_PATH} enthält schon Personen. Mit --ersetzen werden alle Daten überschrieben.`);
  }
  db.transaction(() => {
    db.exec("DELETE FROM einsaetze; DELETE FROM personen; DELETE FROM teams; DELETE FROM events;");
    speichereKonfiguration(db, {
      saison,
      regeln: STANDARD_REGELN,
      events: eventSpalten.map((e) => ({ name: e.name, datum: e.datum, punkte: PUNKTE_JE_EVENT[e.name]! })),
      teams: [],
    });
    const events = ladeDaten(db).events;
    for (const zeile of personenZeilen) {
      speicherePerson(db, null, {
        nachname: String(zeile[nachnameSp!] ?? "").trim(),
        vorname: String(zeile[vornameSp!] ?? "").trim(),
        // Excel-Haken sind echte Wahrheitswerte; alles andere zählt nicht als Einsatz.
        eventIds: eventSpalten.filter((e) => zeile[e.index] === true).map((e) => events[eventSpalten.indexOf(e)]!.id),
      });
    }
  })();
  const ergebnis = ladeDaten(db);
  console.log(`${ergebnis.personen.length} Personen, ${ergebnis.teams.length} Teams, ${ergebnis.events.length} Events nach ${DB_PATH} importiert. Teams kommen beim nächsten Serverstart aus dem Abgleich.`);
  db.close();
}

await main();
