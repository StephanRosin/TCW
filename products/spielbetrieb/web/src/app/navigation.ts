/**
 * Hauptnavigation der öffentlichen Seite.
 */
import type { SiteSettings } from "@tcw/shared";
import type { SectionEntry, SectionItem } from "@tcw/tournament-ui";

export const MAIN_VIEWS = [
  "start",
  "teams",
  "training",
  "matches",
  "results",
  "helferpunkte",
  "team-challenge",
  "player-matches",
  "ratings",
  "tournaments",
  "agenda",
  "plaetze",
  "ticker",
  "guide",
] as const;

export type MainView = (typeof MAIN_VIEWS)[number];

export const DEFAULT_VIEW: MainView = "start";

export type NavItem = SectionItem<MainView>;
export type NavEntry = SectionEntry<MainView>;

/** Hauptnavigation: Teams und Trainingsplan stehen direkt, die übrigen Interclub- und Spielerseiten in Menüs. */
export const NAV_ITEMS: ReadonlyArray<NavEntry> = [
  { view: "start", labelKey: "nav.start" },
  { view: "teams", labelKey: "nav.teams" },
  { view: "training", labelKey: "nav.training" },
  {
    labelKey: "nav.groupInterclub",
    items: [
      { view: "matches", labelKey: "nav.matches" },
      { view: "results", labelKey: "nav.results" },
      { view: "helferpunkte", labelKey: "nav.helferpunkte" },
    ],
  },
  { view: "team-challenge", labelKey: "nav.teamChallenge" },
  {
    labelKey: "nav.groupPlayers",
    items: [
      { view: "player-matches", labelKey: "nav.playerMatches" },
      { view: "ratings", labelKey: "nav.ratings" },
      { view: "ticker", labelKey: "nav.ticker" },
      { view: "guide", labelKey: "nav.guide" },
    ],
  },
  { view: "tournaments", labelKey: "nav.tournaments" },
  { view: "agenda", labelKey: "nav.agenda" },
  { view: "plaetze", labelKey: "nav.plaetze" },
];

/** Ob eine Ansicht laut Einstellungen sichtbar ist (Training/Spieltermine schaltbar). */
export function isViewVisible(view: MainView, settings: SiteSettings): boolean {
  if (view === "training") return settings.showTraining;
  if (view === "matches") return settings.showMatches;
  return true;
}

/** Nav-Einträge ohne ausgeblendete Bereiche; Menüs behalten nur ihre sichtbaren Punkte. */
export function visibleNavItems(settings: SiteSettings): NavEntry[] {
  return NAV_ITEMS.flatMap((entry): NavEntry[] => {
    if ("items" in entry) return [{ ...entry, items: entry.items.filter((item) => isViewVisible(item.view, settings)) }];
    return isViewVisible(entry.view, settings) ? [entry] : [];
  });
}

/** Direkte Hash-Aliase auf den Klassierungsbereich (Untertabs). */
const RATINGS_ALIASES: Record<string, MainView> = {
  changes: "ratings",
  compare: "ratings",
};

export function viewFromHash(hash: string): MainView {
  const key = hash.replace(/^#/, "").trim();
  if (/^guide\/(rackets|strings|pros|tips|physics)$/.test(key)) return "guide";
  if (/^matches\/(teams|leagues|fixtures|team-\d+)$/.test(key)) return "matches";
  if (/^helferpunkte\/team-\d+$/.test(key)) return "helferpunkte";
  if ((MAIN_VIEWS as readonly string[]).includes(key)) {
    return key as MainView;
  }
  return RATINGS_ALIASES[key] ?? DEFAULT_VIEW;
}

export type RatingsSubView = "changes" | "compare";

export function ratingsSubViewFromHash(hash: string): RatingsSubView {
  return hash.replace(/^#/, "").trim() === "compare" ? "compare" : "changes";
}
