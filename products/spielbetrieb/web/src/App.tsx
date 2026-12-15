/**
 * Wurzelkomponente der öffentlichen Seite: Mehrsprachigkeit, Hash-Routing,
 * Layout (Header, Navigation, Inhalt, Footer) und Auswahl der aktiven Ansicht.
 */
import { lazy, Suspense, useCallback, useEffect, useState, type JSX } from "react";
import type { MatchesResponse, ResultType, SiteSettings } from "@tcw/shared";
import { publicApi } from "./api/client.js";
import { useResource, type ResourceState } from "./api/useResource.js";
import { Helferpunkte } from "@tcw/tournament-ui/helferpunkte";
import "@tcw/shared/styles/helferpunkte.css";
import { MobileSections } from "./components/MobileSections.js";
import { SiteHeader } from "./components/SiteHeader.js";
import { SiteFooter } from "./components/SiteFooter.js";
import { I18nProvider, useI18n } from "./i18n/I18nProvider.js";
import { MAIN_ID, SkipLink, SectionTabs } from "@tcw/tournament-ui";
import { useHashRoute } from "./app/useHashRoute.js";
import {
  DEFAULT_VIEW,
  isViewVisible,
  ratingsSubViewFromHash,
  viewFromHash,
  visibleNavItems,
  type MainView,
  type RatingsSubView,
} from "./app/navigation.js";
import { TeamsView } from "./features/teams/TeamsView.js";
import { TickerView } from "./features/ticker/TickerView.js";
import { TrainingView } from "./features/training/TrainingView.js";
import { MatchesView } from "./features/matches/MatchesView.js";
import { RatingsView } from "./features/ratings/RatingsView.js";
import { ResultsView } from "./features/results/ResultsView.js";
import { PlayerMatchesView } from "./features/player-matches/PlayerMatchesView.js";
import { TournamentsView } from "./features/tournaments/TournamentsView.js";
import { AgendaView } from "./features/agenda/AgendaView.js";
import { PlaetzeView } from "./features/plaetze/PlaetzeView.js";
import { StartView } from "./features/start/StartView.js";
import type { EncountRef } from "./features/results/EncountDetail.js";

const Guide = lazy(() => import("./features/guide/Guide.js"));

interface ViewState {
  hash: string;
  view: MainView;
  settings: SiteSettings;
  ratingsSubView: RatingsSubView;
  matchesState: ResourceState<MatchesResponse>;
  pendingEncounter: EncountRef | null;
  navigate: (hash: string) => void;
  openEncounter: (encountId: number, year: string, type: ResultType) => void;
  consumePending: () => void;
}

const noop = (): void => {};

function ActiveView(state: Readonly<ViewState>): JSX.Element {
  switch (state.view) {
    case "start":
      return <StartView settings={state.settings} matchesState={state.matchesState} onOpenEncount={state.openEncounter} />;
    case "teams":
      return <TeamsView calendarYear={state.settings.showMatches && state.matchesState.status === "ready"
        ? state.matchesState.data.calendar?.year : undefined} />;
    case "guide":
      return <Suspense fallback={<progress />}><Guide hash={state.hash} /></Suspense>;
    case "ticker":
      return <TickerView />;
    case "training":
      return <TrainingView />;
    case "matches":
      return <MatchesView state={state.matchesState} onOpenEncount={state.openEncounter} />;
    case "ratings":
      return (
        <RatingsView
          subView={state.ratingsSubView}
          onSubViewChange={(subView) => state.navigate(subView)}
        />
      );
    case "results":
      return (
        <ResultsView
          key="ic"
          api={publicApi.ic}
          pendingEncounter={state.pendingEncounter}
          onConsumePending={state.consumePending}
          onBackToMatches={() => state.navigate("matches")}
        />
      );
    case "helferpunkte":
      return <Helferpunkte load={publicApi.helferpunkte} prefix="helferpunkte/" />;
    case "team-challenge":
      return (
        <ResultsView
          key="tc"
          api={publicApi.tc}
          pendingEncounter={null}
          onConsumePending={noop}
          onBackToMatches={noop}
        />
      );
    case "player-matches":
      return <PlayerMatchesView />;
    case "tournaments":
      return <TournamentsView />;
    case "agenda":
      return <AgendaView />;
    case "plaetze":
      return <PlaetzeView />;
    default:
      return <StartView settings={state.settings} matchesState={state.matchesState} onOpenEncount={state.openEncounter} />;
  }
}

/** Start and Teams bring their own layout; every other view sits in one glass pane. */
function mainClass(view: MainView): string {
  if (view === "start") return "start-main";
  if (view === "helferpunkte") return "points-main";
  if (view === "teams" || view === "guide") return "container";
  return "container glass-pane";
}

function Layout(): JSX.Element {
  const { t } = useI18n();
  const { hash, navigate } = useHashRoute();
  const ratingsSubView = ratingsSubViewFromHash(hash);
  const matchesState = useResource(() => publicApi.matches(), []);
  const settingsState = useResource(() => publicApi.settings(), []);
  // Während des Ladens gelten die Server-Defaults (Training/Spieltermine aus),
  // damit ausgeblendete Tabs nicht kurz aufblitzen.
  const settings =
    settingsState.status === "ready" ? settingsState.data : { showTraining: false, showMatches: false, showWaidcupLink: false, showCmLink: false };
  const requestedView = viewFromHash(hash);
  const view = isViewVisible(requestedView, settings) ? requestedView : DEFAULT_VIEW;
  const items = visibleNavItems(settings);
  const select = (next: MainView) => {
    if (matchMedia("(max-width: 74rem)").matches) window.scrollTo({ top: 0, behavior: "instant" });
    navigate(next);
  };
  // Der Importstand der Vorjahresbegegnungen datiert weder Saisonkalender noch Kader oder Agenda.
  const matches = matchesState.status === "ready" ? matchesState.data : null;
  const preview = matches?.calendar && matches.calendar.year > Number(matches.year);
  const stand = preview && ["start", "matches", "teams", "agenda"].includes(view) ? "" : matches?.updatedAt ?? "";
  const [pendingEncounter, setPendingEncounter] = useState<EncountRef | null>(null);

  useEffect(() => {
    document.title = view === "guide" ? t("nav.guide") + " | TCW" : t("app.documentTitle");
  }, [t, view]);

  const openEncounter = useCallback(
    (encountId: number, year: string, type: ResultType) => {
      setPendingEncounter({ encountId, year, type });
      navigate("results");
    },
    [navigate],
  );
  const consumePending = useCallback(() => setPendingEncounter(null), []);

  return (
    <div className="layout club-layout">
      <SkipLink />
      <SiteHeader nav={
        <SectionTabs items={items} activeView={view} onSelect={select} animateSwipe
          mobile={<MobileSections items={items} active={view} select={select} />} />
      } />
      <main id={MAIN_ID} tabIndex={-1} className={mainClass(view)}>
        {/* Teams and the start page bring their own visible h1. */}
        {view !== "guide" && view !== "teams" && view !== "start" && view !== "helferpunkte" && <h1 className="screen-heading">{t("app.title")}</h1>}
        <ActiveView
          hash={hash}
          view={view}
          settings={settings}
          ratingsSubView={ratingsSubView}
          matchesState={matchesState}
          pendingEncounter={pendingEncounter}
          navigate={navigate}
          openEncounter={openEncounter}
          consumePending={consumePending}
        />
      </main>
      <SiteFooter stand={stand} />
    </div>
  );
}

export function App(): JSX.Element {
  return (
    <I18nProvider>
      <Layout />
    </I18nProvider>
  );
}
