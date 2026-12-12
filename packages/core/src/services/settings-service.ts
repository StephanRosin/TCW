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

async function writeFlag(database: TcwDb, key: string, value: boolean): Promise<void> {
  await database
    .insertInto("settings")
    .values({ key, value: value ? "1" : "0" })
    .onConflict((oc) => oc.column("key").doUpdateSet((eb) => ({ value: eb.ref("excluded.value") })))
    .execute();
}

/** Missing rows mean defaults; a database error is passed on instead of silently hiding tabs. */
export async function getSiteSettings(database: TcwDb): Promise<SiteSettings> {
  const rows = await database.selectFrom("settings").select(["key", "value"]).where("key", "in", Object.values(SETTING_KEYS)).execute();
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  const settings = { ...DEFAULTS };
  for (const flag of FLAGS) {
    const value = stored.get(SETTING_KEYS[flag]);
    if (value !== undefined) settings[flag] = value === "1";
  }
  return settings;
}

/** Only booleans in the patch are written; anything else leaves the stored value alone. */
export async function updateSiteSettings(database: TcwDb, patch: Partial<Record<keyof SiteSettings, unknown>>): Promise<SiteSettings> {
  const writes = FLAGS.flatMap((flag) => {
    const value = patch[flag];
    return typeof value === "boolean" ? [writeFlag(database, SETTING_KEYS[flag], value)] : [];
  });
  await Promise.all(writes);
  return getSiteSettings(database);
}
