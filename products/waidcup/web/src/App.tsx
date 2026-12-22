/**
 * Wurzelkomponente der Waidcup-Seite: Mehrsprachigkeit, Hash-Routing und das
 * Classic-Layout (Header, Tabs, Inhalt, Footer). Die Kiosk-Route rendert
 * chromelos nur das Live-Board.
 */
import { useEffect, type JSX } from "react";
import { I18nProvider, MAIN_ID, SkipLink, useHashRoute, useI18n } from "@tcw/tournament-ui";
import { isAdminHash, parseKioskTarget, viewFromHash, type MainView } from "./app/navigation.js";
import { SiteFooter, SiteHeader, TabBar } from "./components/SiteChrome.js";
import { BracketsView } from "./features/brackets/BracketsView.js";
import { MatchesView } from "./features/matches/MatchesView.js";
import { LiveView } from "./features/live/LiveView.js";
import { LocationView } from "./features/location/LocationView.js";
import { InfosView } from "./features/infos/InfosView.js";
import { GalleryView } from "./features/gallery/GalleryView.js";
import { HelpersView } from "./features/helpers/HelpersView.js";
import { OrderOfPlayView } from "./features/orderofplay/OrderOfPlayView.js";
import { WebcamView } from "./features/webcam/WebcamView.js";
import { TourView } from "./features/tour/TourView.js";
import { KioskView } from "./features/kiosk/KioskView.js";
import { AdminView } from "./features/admin/AdminView.js";

function ActiveView({ view }: Readonly<{ view: MainView }>): JSX.Element {
  switch (view) {
    case "infos":
      return <InfosView />;
    case "gallery":
      return <GalleryView />;
    case "helpers":
      return <HelpersView />;
    case "brackets":
      return <BracketsView />;
    case "matches":
      return <MatchesView />;
    case "orderofplay":
      return <OrderOfPlayView />;
    case "live":
      return <LiveView />;
    case "webcam":
      return <WebcamView />;
    case "tour":
      return <TourView />;
    default:
      return <LocationView />;
  }
}

function Layout(): JSX.Element {
  const { t } = useI18n();
  const { hash, navigate } = useHashRoute();

  const view = viewFromHash(hash);
  const planning = view === "planung-2027";
  useEffect(() => {
    document.title = planning ? `${t("nav.planning")} | Waidcup` : t("app.documentTitle");
  }, [t, planning]);

  const kioskTarget = parseKioskTarget(hash);
  if (kioskTarget) {
    return <KioskView target={kioskTarget} />;
  }

  if (isAdminHash(hash)) {
    return <AdminView />;
  }

  return (
    <div className="layout club-layout">
      <SkipLink />
      <SiteHeader nav={<TabBar activeView={view} onSelect={(next) => navigate(next)} />} />
      <main id={MAIN_ID} tabIndex={-1} className="container">
        {planning ? <AdminView planning /> : (
          <>
            <div className="season">
              <div><div className="season__year">{t("app.season", { year: 2026 })}</div><h1>Waidcup</h1></div>
            </div>
            {view === "location" ? <ActiveView view={view} /> : <div className="glass-pane"><ActiveView view={view} /></div>}
          </>
        )}
      </main>
      <SiteFooter />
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
