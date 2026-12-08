/**
 * Helferpunkte: Wie nah ist jedes Interclub-Team an seinem Helferziel?
 *
 * Modell (Vorlage „Berechnung Helfereinsätze.xlsx“, Variante 2):
 * - Jede Person bekommt pro Event, bei dem sie hilft, einmal die Punkte des Events
 *   (mehrere Waidcup-Schichten zählen also nicht mehrfach).
 * - Das Teamziel wächst mit der Zahl der Einzel: basisZiel × Einzel / basisEinzel,
 *   auf halbe Punkte aufgerundet (4 Einzel → 10, 5 → 12.5, 6 → 15).
 * - Zweite Kennzahl: Anteil der Spieler, die überhaupt mindestens einmal helfen.
 * Nur Personen mit Team zählen; Helfer ohne IC-Team stehen nicht in der Statistik.
 */

export interface HelferRegeln {
  /** Punkteziel eines Teams mit `basisEinzel` Einzeln. */
  basisZiel: number;
  basisEinzel: number;
  /** Ganzzahliger Prozentwert, z. B. 70. */
  beteiligungProzent: number;
}

export interface HelferEvent {
  id: number;
  name: string;
  /** Freitext wie „4.4.“ oder „17.–26.7.“. */
  datum: string;
  /** Die Tage als ISO-Datum, damit andere Sprachen das Datum selbst formatieren (fehlt im Archiv). */
  tage?: string[];
  punkte: number;
}

export interface HelferTeam {
  id: number;
  name: string;
  einzel: number;
  /** Captain laut tcw.sterostxc.ch; öffentlich sichtbar wie dort. */
  captain: string | null;
}

export interface HelferPerson {
  id: number;
  nachname: string;
  vorname: string;
  /** null = kein IC-Spieler, zählt nicht für die Teamauswertung. Kommt aus dem Spielbetrieb. */
  teamId: number | null;
  /** Spieler-ID auf tcw.sterostxc.ch, null für Helfer ohne IC-Team. */
  spielerId: number | null;
  /** War einem Team zugeordnet, ist beim letzten Abgleich aber auf tcw.sterostxc.ch nicht mehr aufgetaucht. */
  teamVerloren: boolean;
  eventIds: number[];
}

/** Ergebnis des letzten Abgleichs mit den Teams auf tcw.sterostxc.ch. */
export interface AbgleichBericht {
  zeit: string;
  /** Gesetzt, wenn der Abgleich gescheitert ist; die Zuordnung ist dann die vom letzten Erfolg. */
  fehler: string | null;
  teams: number;
  spieler: number;
  /** Spieler, die es im Helfer-Bestand noch nicht gab und neu angelegt wurden. */
  neuAngelegt: string[];
  /** Nur über einen ähnlichen Namen zugeordnet (Tippfehler auf einer Seite), zum Nachprüfen. */
  unscharf: Array<{ spieler: string; person: string }>;
}

export interface HelferDaten {
  saison: string;
  regeln: HelferRegeln;
  events: HelferEvent[];
  teams: HelferTeam[];
  personen: HelferPerson[];
  abgleich: AbgleichBericht | null;
}

export interface TeamStand {
  teamId: number;
  name: string;
  captain: string | null;
  einzel: number;
  ziel: number;
  punkte: number;
  /** punkte / ziel, kann über 1 liegen. */
  anteil: number;
  spieler: number;
  beteiligte: number;
  zielBeteiligte: number;
}

/** Öffentliche Auswertung: keine Namen, nur Summen pro Team. */
export interface HelferAuswertung {
  saison: string;
  regeln: HelferRegeln;
  events: HelferEvent[];
  teams: TeamStand[];
}

export const STANDARD_REGELN: HelferRegeln = { basisZiel: 10, basisEinzel: 4, beteiligungProzent: 70 };

const HALBE_PUNKTE = 2;

export function teamZiel(einzel: number, regeln: HelferRegeln): number {
  return Math.ceil(((regeln.basisZiel * einzel) / regeln.basisEinzel) * HALBE_PUNKTE) / HALBE_PUNKTE;
}

export function zielBeteiligte(spieler: number, regeln: HelferRegeln): number {
  // Ganzzahlig rechnen: 10 × 0.7 ergibt in Gleitkomma nicht immer genau 7.
  return Math.ceil((spieler * regeln.beteiligungProzent) / 100);
}

export function auswerten(daten: HelferDaten): HelferAuswertung {
  const punkteJeEvent = new Map(daten.events.map((event) => [event.id, event.punkte]));
  const teams = daten.teams.map((team): TeamStand => {
    const mitglieder = daten.personen.filter((person) => person.teamId === team.id);
    // Set: ein Event zählt pro Person nur einmal, auch wenn es doppelt erfasst wäre.
    const punkte = mitglieder.reduce(
      (summe, person) =>
        summe + [...new Set(person.eventIds)].reduce((s, id) => s + (punkteJeEvent.get(id) ?? 0), 0),
      0,
    );
    const ziel = teamZiel(team.einzel, daten.regeln);
    return {
      teamId: team.id,
      name: team.name,
      captain: team.captain,
      einzel: team.einzel,
      ziel,
      punkte,
      anteil: ziel > 0 ? punkte / ziel : 0,
      spieler: mitglieder.length,
      beteiligte: mitglieder.filter((person) => person.eventIds.length > 0).length,
      zielBeteiligte: zielBeteiligte(mitglieder.length, daten.regeln),
    };
  });
  teams.sort((a, b) => b.anteil - a.anteil || a.name.localeCompare(b.name, "de"));
  return { saison: daten.saison, regeln: daten.regeln, events: daten.events, teams };
}

/**
 * Standard-Einzelzahl eines neu aus dem Spielbetrieb übernommenen Teams: Damen spielen 4 Einzel,
 * Herren 6, die Herren 45+ und 55+ spielen 5. Danach ist die Zahl im Admin änderbar.
 */
export function einzelFuerTeam(gender: string, category: string): number {
  if (gender === "Damen") return 4;
  if (gender === "Herren") return ["45+", "55+"].includes(category.trim()) ? 5 : 6;
  throw new Error(`Einzelzahl für Teams der Gruppe „${gender}“ unbekannt: Regel in einzelFuerTeam ergänzen.`);
}
