/**
 * Einstellungen der öffentlichen Seite (Sichtbarkeit einzelner Tabs).
 *
 * Persistenz als Schlüssel/Wert-Paare in der `settings`-Tabelle. Fehlt ein
 * Schlüssel, gilt der Default (Trainingsplan und Spieltermine aus, die
 * App-Knöpfe Waidcup und Clubmeisterschaft an).
 */
import type { SiteSettings } from "@tcw/shared";
import type { TcwDb } from "../db/kysely.js";

const SETTING_KEYS: Record<keyof SiteSettings, string> = {
  showTraining: "show_training",
  showMatches: "show_matches",
  showWaidcupLink: "show_waidcup_link",
  showCmLink: "show_cm_link",
};

const DEFAULTS: SiteSettings = {
  showTraining: false,
  showMatches: false,
  showWaidcupLink: true,
  showCmLink: true,
};

const FLAGS = Object.keys(SETTING_KEYS) as Array<keyof SiteSettings>;

async function readFlag(database: TcwDb, key: string, fallback: boolean): Promise<boolean> {
  const row = await database.selectFrom("settings").select("value").where("key", "=", key).executeTakeFirst();
  return row ? row.value === "1" : fallback;
}

async function writeFlag(database: TcwDb, key: string, value: boolean): Promise<void> {
  await database
    .insertInto("settings")
    .values({ key, value: value ? "1" : "0" })
    .onConflict((oc) => oc.column("key").doUpdateSet((eb) => ({ value: eb.ref("excluded.value") })))
    .execute();
}

/** Missing rows mean defaults; a database error is passed on instead of silently hiding tabs. */
export async function getSiteSettings(database: TcwDb): Promise<SiteSettings> {
  const settings = { ...DEFAULTS };
  for (const flag of FLAGS) settings[flag] = await readFlag(database, SETTING_KEYS[flag], DEFAULTS[flag]);
  return settings;
}

/** Only booleans in the patch are written; anything else leaves the stored value alone. */
export async function updateSiteSettings(database: TcwDb, patch: Partial<Record<keyof SiteSettings, unknown>>): Promise<SiteSettings> {
  for (const flag of FLAGS) {
    const value = patch[flag];
    if (typeof value === "boolean") await writeFlag(database, SETTING_KEYS[flag], value);
  }
  return getSiteSettings(database);
}
