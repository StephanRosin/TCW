/**
 * Abgleich mit dem Spielbetrieb: Teams (Name, Captain, Reihenfolge) kommen von tcw.sterostxc.ch/api/teams,
 * diese Liste ist führend. Der Kader jedes Teams kommt seit C8b direkt aus core.team_assignment (db.ts).
 */
import { einzelFuerTeam, type AbgleichBericht } from "@tcw/shared";
import { setzeEinstellung, type HelferDb } from "./db.js";

export const TEAMS_URL = process.env.HELFER_TEAMS_URL ?? "https://tcw.sterostxc.ch/api/teams";
const ABRUF_TIMEOUT_MS = 15_000;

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

/** Schreibt die Teams in einer Transaktion; gibt den gespeicherten Bericht zurück. */
export function uebernimmTeams(db: HelferDb, teams: ExternesTeam[]): Promise<AbgleichBericht> {
  return db.transaction().execute(async (trx) => {
    const bericht: AbgleichBericht = {
      zeit: new Date().toISOString(),
      fehler: null,
      teams: teams.length,
      spieler: new Set(teams.flatMap((t) => t.players.map((p) => p.id))).size,
      neuAngelegt: [],
      unscharf: [],
    };

    for (const [index, team] of teams.entries()) {
      const captain = team.players.find((s) => s.captainStatus === CAPTAIN)?.name.trim() ?? null;
      // Ein Statement statt SELECT + INSERT: laufen der stuendliche und ein manueller Abgleich
      // gleichzeitig, verletzte das zweite INSERT sonst die UNIQUE-Bedingung auf extern_id.
      // „einzel“ pflegt der Admin; es wird nur beim Anlegen vorgeschlagen.
      await trx
        .insertInto("teams")
        .values({ name: team.title, einzel: einzelFuerTeam(team.gender, team.category), captain, sortierung: index, extern_id: team.id })
        .onConflict((oc) => oc.column("extern_id").doUpdateSet({ name: team.title, captain, sortierung: index }))
        .execute();
    }

    const externIds = teams.map((t) => t.id);
    // An empty NOT IN list is invalid SQL in PostgreSQL; without external ids every team goes.
    const weg = await trx
      .selectFrom("teams")
      .select("id")
      .$if(externIds.length > 0, (qb) => qb.where((eb) => eb.or([eb("extern_id", "is", null), eb("extern_id", "not in", externIds)])))
      .execute();
    if (weg.length > 0) {
      const ids = weg.map((t) => t.id);
      // The archive rows (personen, read by nobody since C8b) still point at teams.
      await trx.updateTable("personen").set({ team_id: null }).where("team_id", "in", ids).execute();
      await trx.deleteFrom("teams").where("id", "in", ids).execute();
    }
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
    try {
      await setzeEinstellung(db, "abgleich", JSON.stringify(bericht));
    } catch (error_) {
      // Fehler beim Speichern des Berichts, meist dieselbe Ursache (Datenbank weg); der Bericht kommt trotzdem beim Aufrufer an.
      bericht.fehler += ` Bericht nicht gespeichert: ${(error_ as Error).message}`;
    }
    return bericht;
  }
}
