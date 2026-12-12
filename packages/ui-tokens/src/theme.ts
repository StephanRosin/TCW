/**
 * Light/dark theme of all TCW apps: `data-theme` on <html>, stored under the same key the public
 * site used before and shared across the apps by cookie (prefs.ts). Older theme names (club, nacht,
 * sand, wald, schiefer, night) map onto the two themes, so nobody loses their choice. Without a stored choice the system setting decides.
 */
import { readPref, refreshPref, writePref } from "./prefs.js";

export { cookieFor, readPref, refreshPref, writePref } from "./prefs.js";

export const THEMES = ["hell", "dunkel"] as const;
export type Theme = (typeof THEMES)[number];

const STORAGE_KEY = "tcw-theme";
const LEGACY_DARK = new Set(["nacht", "night", "schiefer"]);

export function themeFromStored(value: string | null, systemDark: boolean): Theme {
  if (value === "hell" || value === "dunkel") return value;
  if (value) return LEGACY_DARK.has(value) ? "dunkel" : "hell";
  return systemDark ? "dunkel" : "hell";
}

export function getStoredTheme(): Theme {
  const stored = readPref(STORAGE_KEY);
  const systemDark = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
  return themeFromStored(stored, systemDark);
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  writePref(STORAGE_KEY, theme);
}

// Apply early, before the first render, so the page does not flash in the wrong theme.
if (typeof document !== "undefined") {
  document.documentElement.dataset.theme = getStoredTheme();
  refreshPref(STORAGE_KEY);
}
