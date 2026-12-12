/**
 * Geteilte React-Bausteine der TCW-Websites (Spielbetrieb + Waidcup):
 * Mehrsprachigkeit, Ladezustände sowie Turnierbaum- und Matchlisten-Anzeige.
 */
export { I18nProvider, LOCALES, useI18n } from "./I18nProvider.js";
export { useResource, type ResourceState } from "./useResource.js";
export { useHashRoute } from "./useHashRoute.js";
export { useSelectedInView } from "./useSelectedInView.js";
export { ResourceView } from "./ResourceView.js";
export { LanguageSwitch } from "./LanguageSwitch.js";
export { ThemeSwitch } from "./ThemeSwitch.js";
export { SiteHeader } from "./SiteHeader.js";
export { MAIN_ID, SkipLink } from "./SkipLink.js";
export { THEMES, applyTheme, getStoredTheme, type Theme } from "./theme.js";
export { TournamentBracket } from "./TournamentBracket.js";
export { MatchList } from "./MatchList.js";
export { PoolStandings } from "./PoolStandings.js";
export { PlayerLink } from "./PlayerLink.js";
export { sortTournamentMatches, type MatchListOrder } from "./matchOrder.js";
export { translateRound } from "./roundLabel.js";
export { ChampionBanner } from "./ChampionBanner.js";
export { championLabelKey, poolChampionNames } from "./champion.js";
export { womenEvents, menEvents, otherEvents } from "./eventGrouping.js";
export { CompactHeader, CompactMenu } from "./CompactHeader.js";
export { SectionTabs, type SectionEntry, type SectionGroup, type SectionItem } from "./SectionTabs.js";
