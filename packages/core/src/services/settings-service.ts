/**
 * Einstellungen der öffentlichen Seite (Sichtbarkeit einzelner Tabs).
 *
 * Persistenz als Schlüssel/Wert-Paare in der `settings`-Tabelle. Fehlt ein
 * Schlüssel, gilt der Default (für dieses Jahr sind Trainingsplan und
 * Spieltermine ausgeblendet).
 */
import type { SiteSettings } from "@tcw/shared";
import type { TcwDb } from "../db/kysely.js";

const SETTING_KEYS = {
  showTraining: "show_training",
  showMatches: "show_matches",
} as const;

const DEFAULTS: SiteSettings = {
  showTraining: false,
  showMatches: false,
};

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

export async function getSiteSettings(database: TcwDb): Promise<SiteSettings> {
  try {
    return {
      showTraining: await readFlag(database, SETTING_KEYS.showTraining, DEFAULTS.showTraining),
      showMatches: await readFlag(database, SETTING_KEYS.showMatches, DEFAULTS.showMatches),
    };
  } catch (error) {
    // Only a missing table in a readonly SQLite file before the first migration means "defaults". On
    // PostgreSQL the schema is migrated before any app connects: a missing table there is a wrong
    // DATABASE_URL, and a lost connection must fail too instead of silently hiding tabs.
    if (!/no such table/.test(String(error))) throw error;
    return { ...DEFAULTS };
  }
}

export async function updateSiteSettings(
  database: TcwDb,
  patch: Partial<SiteSettings>,
): Promise<SiteSettings> {
  if (patch.showTraining !== undefined) {
    await writeFlag(database, SETTING_KEYS.showTraining, patch.showTraining === true);
  }
  if (patch.showMatches !== undefined) {
    await writeFlag(database, SETTING_KEYS.showMatches, patch.showMatches === true);
  }
  return getSiteSettings(database);
}
