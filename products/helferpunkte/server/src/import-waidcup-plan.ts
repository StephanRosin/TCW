/**
 * Waidcup-Einsätze aus dem Helferplan der Waidcup-Seite übernehmen
 * (`products/waidcup/web/src/features/helpers/planData.ts`). Wer im Plan steht, bekommt den Haken
 * beim Event „Waidcup“; vorhandene Haken bleiben, entfernt wird nichts.
 *
 *   npm -w @tcw/helfer-server run import-waidcup -- <zuordnung.json> [--anwenden]
 *
 * Im Plan stehen nur Vornamen, teils mit Initiale („Stephan R.“). Eindeutige Vornamen ordnet das
 * Skript selbst zu. Mehrdeutige, Spitznamen und Gäste stehen in der Zuordnungsdatei:
 *   { "Anne": "Anne-Kathrin Schulze", "Decks": "Martina Decker", "Sofia": null }
 * Ein Name ohne Person wird als Helfer ohne IC-Team angelegt, `null` heisst „nicht zählen“.
 * Die Datei enthält Namen und liegt deshalb neben der Datenbank, nicht im Repository.
 * Ohne --anwenden zeigt das Skript nur, was es tun würde.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { playerNameKey } from "@tcw/shared";
import { ladeDaten, openHelferDb, speicherePerson } from "./db.js";

const DB_PATH = process.env.HELFER_DB_PATH ?? resolve(import.meta.dirname, "../../../../data/helfer.sqlite");
const DATABASE_URL = process.env.DATABASE_URL?.trim() ?? "";
const PLAN_PFAD =
  process.env.WAIDCUP_PLAN ?? resolve(import.meta.dirname, "../../../waidcup/web/src/features/helpers/planData.ts");
const EVENT = "Waidcup";

/** Ausschnitt aus planData.ts, den der Import braucht. */
interface Plan {
  DAYS: ReadonlyArray<{ cells: Partial<Record<string, { lines: Array<{ names: string }> }>> }>;
}

/** Alle Namen des Plans; „?“ steht für eine offene Schicht. */
export function planNamen(plan: Plan): string[] {
  const alle = plan.DAYS.flatMap((tag) => Object.values(tag.cells))
    .flatMap((zelle) => zelle?.lines ?? [])
    .flatMap((zeile) => zeile.names.split(";").map((n) => n.trim()));
  return [...new Set(alle.filter((name) => name && name !== "?"))].sort((a, b) => a.localeCompare(b, "de"));
}

export interface PlanPerson {
  id: number;
  vorname: string;
  nachname: string;
}

/** Ergebnis je Planname: Person-ID, eine neu anzulegende Person, bewusst ignoriert, oder offen. */
export type PlanTreffer =
  | { art: "person"; id: number }
  | { art: "neu"; vorname: string; nachname: string }
  | { art: "ignoriert" }
  | { art: "offen"; kandidaten: string[] };

const ohneAkzente = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function ordnePlanZu(
  name: string,
  personen: PlanPerson[],
  zuordnung: Record<string, string | null>,
): PlanTreffer {
  if (name in zuordnung) {
    const ziel = zuordnung[name];
    if (ziel === null || ziel === undefined) return { art: "ignoriert" };
    const person = personen.find((p) => playerNameKey(`${p.vorname} ${p.nachname}`) === playerNameKey(ziel));
    if (person) return { art: "person", id: person.id };
    const teile = ziel.trim().split(/\s+/);
    const nachname = teile.pop()!;
    return { art: "neu", vorname: teile.join(" "), nachname };
  }
  // „Stephan R.“ → Vorname Stephan, Nachname beginnt mit R
  const [vorname, initiale] = name.split(/\s+/);
  const kandidaten = personen.filter(
    (p) =>
      ohneAkzente(p.vorname.split(/[\s-]/)[0]!) === ohneAkzente(vorname!) &&
      (!initiale || ohneAkzente(p.nachname).startsWith(ohneAkzente(initiale.replace(".", "")))),
  );
  if (kandidaten.length === 1) return { art: "person", id: kandidaten[0]!.id };
  return { art: "offen", kandidaten: kandidaten.map((p) => `${p.vorname} ${p.nachname}`) };
}

async function main(): Promise<void> {
  const zuordnungsDatei = process.argv.slice(2).find((a) => !a.startsWith("--"));
  if (!zuordnungsDatei) throw new Error("Aufruf: import-waidcup -- <zuordnung.json> [--anwenden]");
  const anwenden = process.argv.includes("--anwenden");
  const zuordnung = JSON.parse(readFileSync(zuordnungsDatei, "utf8")) as Record<string, string | null>;
  const plan = (await import(pathToFileURL(PLAN_PFAD).href)) as Plan;

  const db = openHelferDb({ databaseUrl: DATABASE_URL, filePath: DB_PATH });
  const daten = await ladeDaten(db);
  const event = daten.events.find((e) => e.name === EVENT);
  if (!event) throw new Error(`Event „${EVENT}“ fehlt in der Datenbank.`);

  const namen = planNamen(plan);
  const unbenutzt = Object.keys(zuordnung).filter((n) => !namen.includes(n));
  if (unbenutzt.length > 0) throw new Error(`Zuordnung nennt Namen, die nicht im Plan stehen: ${unbenutzt.join(", ")}`);
  const ergebnisse = namen.map((name) => ({ name, treffer: ordnePlanZu(name, daten.personen, zuordnung) }));
  const offen = ergebnisse.filter((e) => e.treffer.art === "offen");
  if (offen.length > 0) {
    for (const { name, treffer } of offen) {
      const kandidaten = treffer.art === "offen" && treffer.kandidaten.length ? treffer.kandidaten.join(" | ") : "keine Person";
      console.error(`offen: ${name} → ${kandidaten}`);
    }
    throw new Error(`${offen.length} Namen ohne Zuordnung; in ${zuordnungsDatei} ergänzen.`);
  }

  await db.transaction().execute(async (trx) => {
    for (const { name, treffer } of ergebnisse) {
      if (treffer.art === "ignoriert") {
        console.log(`${name.padEnd(14)} ignoriert`);
        continue;
      }
      if (treffer.art === "neu") {
        console.log(`${name.padEnd(14)} → neu ohne IC-Team: ${treffer.vorname} ${treffer.nachname}`);
        if (anwenden) await speicherePerson(trx, null, { vorname: treffer.vorname, nachname: treffer.nachname, eventIds: [event.id] });
        continue;
      }
      if (treffer.art !== "person") continue;
      const person = daten.personen.find((p) => p.id === treffer.id)!;
      const hatHaken = person.eventIds.includes(event.id);
      console.log(`${name.padEnd(14)} → ${person.vorname} ${person.nachname}${hatHaken ? "" : "  + Waidcup"}`);
      if (anwenden && !hatHaken) {
        await trx
          .insertInto("einsaetze")
          .values({ person_id: person.id, event_id: event.id })
          .onConflict((oc) => oc.columns(["person_id", "event_id"]).doNothing())
          .execute();
      }
    }
  });
  const imPlan = new Set(ergebnisse.flatMap((e) => (e.treffer.art === "person" ? [e.treffer.id] : [])));
  const nurExcel = daten.personen.filter((p) => p.eventIds.includes(event.id) && !imPlan.has(p.id));
  const nurExcelNamen = nurExcel.map((p) => p.vorname + " " + p.nachname).join(", ") || "keine";
  console.log(`\nWaidcup-Haken ohne Eintrag im Plan (bleiben): ${nurExcelNamen}`);
  console.log(anwenden ? "Angewendet." : "Probelauf – mit --anwenden übernehmen.");
  await db.destroy();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
