/**
 * Abgleich mit dem Spielbetrieb: Teams und Teamzuordnung der Spieler kommen von
 * tcw.sterostxc.ch/api/teams, diese Liste ist führend. Der Admin kann Teams nicht zuordnen.
 *
 * Zuordnung je Spieler: zuerst über die gespeicherte Spieler-ID, dann über den Namen
 * (Reihenfolge, Akzente und Gross/klein egal), zuletzt unscharf, wenn genau eine Person
 * höchstens zwei Zeichen abweicht — „Laura-Andreaa Sîrbu“ ist dieselbe wie „Laura-Andreea Sirbu“.
 */
import { sql } from "kysely";
import { einzelFuerTeam, playerNameKey, type AbgleichBericht } from "@tcw/shared";
import { setzeEinstellung, type HelferDb } from "./db.js";

export const TEAMS_URL = process.env.HELFER_TEAMS_URL ?? "https://tcw.sterostxc.ch/api/teams";
const ABRUF_TIMEOUT_MS = 15_000;
const MAX_TIPPFEHLER = 2;

export interface ExternerSpieler {
  id: number;
  name: string;
  /** 1 = Captain, 2 = Co-Captain, 0 = Spieler */
  captainStatus?: number;
  /** The person's other team in the season; Helferpunkte keeps only the Hauptteam. */
  secondary?: boolean;
}

const CAPTAIN = 1;

export interface ExternesTeam {
  id: number;
  title: string;
  gender: string;
  category: string;
  players: ExternerSpieler[];
}

/** Prüft die Antwort von /api/teams, statt bei einem geänderten Format still alles zu entkoppeln. */
export function pruefeTeams(json: unknown): ExternesTeam[] {
  const antwort = json as { damen?: unknown; herren?: unknown };
  if (!Array.isArray(antwort?.damen) || !Array.isArray(antwort?.herren)) {
    throw new TypeError("Antwort von /api/teams hat keine Listen „damen“ und „herren“.");
  }
  const teams = [...antwort.damen, ...antwort.herren] as ExternesTeam[];
  for (const team of teams) {
    const ok =
      Number.isInteger(team?.id) &&
      typeof team.title === "string" &&
      typeof team.gender === "string" &&
      typeof team.category === "string" &&
      Array.isArray(team.players) &&
      team.players.every((p) => Number.isInteger(p?.id) && typeof p.name === "string" && p.name.trim() !== "");
    if (!ok) throw new TypeError(`Team in /api/teams hat ein unerwartetes Format: ${JSON.stringify(team).slice(0, 200)}`);
  }
  if (teams.length === 0) throw new Error("/api/teams liefert keine Teams; Abgleich abgebrochen, damit nicht alle Zuordnungen verloren gehen.");
  if (teams.every((t) => t.players.length === 0)) {
    throw new Error("/api/teams liefert nur leere Teams; Abgleich abgebrochen, damit nicht alle Zuordnungen verloren gehen.");
  }
  return teams;
}

export async function ladeTeams(url = TEAMS_URL): Promise<ExternesTeam[]> {
  const antwort = await fetch(url, { signal: AbortSignal.timeout(ABRUF_TIMEOUT_MS) });
  if (!antwort.ok) throw new Error(`${url} antwortet mit ${antwort.status}.`);
  return pruefeTeams(await antwort.json());
}

function abstand(a: string, b: string): number {
  let vorher = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const zeile = [i];
    for (let j = 1; j <= b.length; j++) {
      zeile[j] = Math.min(vorher[j]! + 1, zeile[j - 1]! + 1, vorher[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    vorher = zeile;
  }
  return vorher[b.length]!;
}

export interface BekanntePerson {
  id: number;
  name: string;
  spielerId: number | null;
}

export interface Treffer {
  personId: number;
  unscharf: boolean;
}

/** Ordnet jedem Spieler höchstens eine Person zu; jede Person wird höchstens einmal vergeben. */
export function ordneZu(personen: BekanntePerson[], spieler: ExternerSpieler[]): Map<number, Treffer> {
  const treffer = new Map<number, Treffer>();
  const frei = new Set(personen.map((p) => p.id));
  const vergib = (spielerId: number, personId: number, unscharf: boolean) => {
    treffer.set(spielerId, { personId, unscharf });
    frei.delete(personId);
  };
  const schluessel = new Map(personen.map((p) => [p.id, playerNameKey(p.name)]));

  for (const s of spieler) {
    const person = personen.find((p) => p.spielerId === s.id);
    if (person) vergib(s.id, person.id, false);
  }
  for (const s of spieler.filter((x) => !treffer.has(x.id))) {
    const gleich = [...frei].filter((id) => schluessel.get(id) === playerNameKey(s.name));
    if (gleich.length === 1) vergib(s.id, gleich[0]!, false);
  }
  for (const s of spieler.filter((x) => !treffer.has(x.id))) {
    const aehnlich = [...frei].filter((id) => abstand(schluessel.get(id)!, playerNameKey(s.name)) <= MAX_TIPPFEHLER);
    if (aehnlich.length === 1) vergib(s.id, aehnlich[0]!, true);
  }
  return treffer;
}

/**
 * A person in several teams appears once per team with the same id: one entry per id, the
 * Hauptteam, else (no Hauptteam marked) the first team listed.
 */
function einEintragJeSpieler(teams: ExternesTeam[], teamIdJeExtern: Map<number, number>): Array<ExternerSpieler & { teamId: number }> {
  const jeId = new Map<number, ExternerSpieler & { teamId: number }>();
  for (const team of teams) {
    for (const s of team.players) {
      const bisher = jeId.get(s.id);
      if (!bisher || (bisher.secondary && !s.secondary)) jeId.set(s.id, { ...s, teamId: teamIdJeExtern.get(team.id)! });
    }
  }
  return [...jeId.values()];
}

/** Schreibt Teams und Zuordnung in einer Transaktion; gibt den gespeicherten Bericht zurück. */
export function uebernimmTeams(db: HelferDb, teams: ExternesTeam[]): Promise<AbgleichBericht> {
  return db.transaction().execute(async (trx) => {
    const bericht: AbgleichBericht = {
      zeit: new Date().toISOString(),
      fehler: null,
      teams: teams.length,
      spieler: 0,
      neuAngelegt: [],
      unscharf: [],
    };

    const teamIdJeExtern = new Map<number, number>();
    for (const [index, team] of teams.entries()) {
      const captain = team.players.find((s) => s.captainStatus === CAPTAIN)?.name.trim() ?? null;
      const vorhanden = await trx.selectFrom("teams").select("id").where("extern_id", "=", team.id).executeTakeFirst();
      if (vorhanden) {
        await trx.updateTable("teams").set({ name: team.title, captain, sortierung: index }).where("id", "=", vorhanden.id).execute();
        teamIdJeExtern.set(team.id, vorhanden.id);
      } else {
        const neu = await trx
          .insertInto("teams")
          .values({ name: team.title, einzel: einzelFuerTeam(team.gender, team.category), captain, sortierung: index, extern_id: team.id })
          .returning("id")
          .executeTakeFirstOrThrow();
        teamIdJeExtern.set(team.id, neu.id);
      }
    }

    const personen = await trx
      .selectFrom("personen")
      .select(["id", sql<string>`vorname || ' ' || nachname`.as("name"), "spieler_id as spielerId", "team_id as teamId", "nachname", "vorname"])
      .orderBy("id")
      .execute();
    const alleSpieler = einEintragJeSpieler(teams, teamIdJeExtern);
    bericht.spieler = alleSpieler.length;
    const treffer = ordneZu(personen, alleSpieler);

    // Erst alle lösen, dann neu setzen: spieler_id ist eindeutig und kann die Person wechseln.
    await trx.updateTable("personen").set({ spieler_id: null, team_id: null }).execute();
    for (const s of alleSpieler) {
      const t = treffer.get(s.id);
      if (t) {
        await trx.updateTable("personen").set({ spieler_id: s.id, team_id: s.teamId, team_verloren: 0 }).where("id", "=", t.personId).execute();
        if (t.unscharf) bericht.unscharf.push({ spieler: s.name, person: personen.find((p) => p.id === t.personId)!.name });
      } else {
        // shortcut: „Vorname Nachname“ wird am letzten Leerzeichen geteilt; zweiteilige Nachnamen danach im Admin korrigieren.
        const teile = s.name.trim().split(/\s+/);
        const nachname = teile.pop()!;
        await trx.insertInto("personen").values({ nachname, vorname: teile.join(" "), team_id: s.teamId, spieler_id: s.id }).execute();
        bericht.neuAngelegt.push(s.name);
      }
    }
    const vergeben = new Set([...treffer.values()].map((t) => t.personId));
    for (const person of personen) {
      if (person.teamId !== null && !vergeben.has(person.id)) {
        await trx.updateTable("personen").set({ team_verloren: 1 }).where("id", "=", person.id).execute();
      }
    }
    const externIds = teams.map((t) => t.id);
    // An empty NOT IN list is invalid SQL in PostgreSQL; without external ids every team goes.
    await trx
      .deleteFrom("teams")
      .$if(externIds.length > 0, (qb) => qb.where((eb) => eb.or([eb("extern_id", "is", null), eb("extern_id", "not in", externIds)])))
      .execute();
    await setzeEinstellung(trx, "abgleich", JSON.stringify(bericht));
    return bericht;
  });
}

/** Abruf plus Übernahme. Scheitert etwas, bleibt die bisherige Zuordnung und der Bericht zeigt den Fehler. */
export async function gleicheAb(db: HelferDb, url = TEAMS_URL): Promise<AbgleichBericht> {
  try {
    return await uebernimmTeams(db, await ladeTeams(url));
  } catch (error) {
    const bericht: AbgleichBericht = {
      zeit: new Date().toISOString(),
      fehler: `Abgleich mit ${url} gescheitert: ${(error as Error).message}`,
      teams: 0,
      spieler: 0,
      neuAngelegt: [],
      unscharf: [],
    };
    await setzeEinstellung(db, "abgleich", JSON.stringify(bericht));
    return bericht;
  }
}
