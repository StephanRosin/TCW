/**
 * Header, Tab-Navigation und Footer der Waidcup-Seite im Look der Spielbetriebsseite (gleiche
 * CSS-Klassen aus @tcw/shared/styles/app.css); die Link-Buttons sind die gemeinsamen .tcw-btn.
 */
import type { JSX, ReactNode } from "react";
import {
  CompactHeader,
  useI18n,
  SectionTabs,
} from "@tcw/tournament-ui";

const DIRECTOR_PHONE = "41798500326";
import { NAV_ITEMS, type MainView } from "../app/navigation.js";
import { filterNavForViewport } from "../app/navFilter.js";
import { useIsMobile } from "../hooks/useIsMobile.js";

export function SiteHeader({ nav }: Readonly<{ nav: ReactNode }>): JSX.Element {
  const { t } = useI18n();
  return (
    <CompactHeader nav={nav}>
      <a
        className="header-partner"
        href="https://www.stadt-zuerich.ch/de/stadtleben/sport-und-erholung.html"
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Stadt Zürich – Sport und Erholung"
      >
        <span
          className="wc-mask-icon header-partner__logo"
          aria-hidden="true"
        />
        <span>Stadt Zürich</span>
        <span className="tcw-btn__icon header-arrow" aria-hidden="true">
          ↗
        </span>
      </a>
      <a
        className="header-contact"
        href={`https://wa.me/${DIRECTOR_PHONE}?text=${encodeURIComponent(t("app.contactMessage"))}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        <span
          className="wc-mask-icon header-contact__icon"
          aria-hidden="true"
        />
        <span>{t("app.contactDirector")}</span>
        <span className="tcw-btn__icon header-arrow" aria-hidden="true">
          ↗
        </span>
      </a>
    </CompactHeader>
  );
}

export function TabBar({
  activeView,
  onSelect,
}: Readonly<{
  activeView: MainView;
  onSelect: (view: MainView) => void;
}>): JSX.Element {
  const isMobile = useIsMobile();
  return <SectionTabs items={filterNavForViewport(NAV_ITEMS, isMobile)} activeView={activeView} onSelect={onSelect} />;
}

export function SiteFooter(): JSX.Element {
  const { t } = useI18n();
  return (
    <footer className="site-footer">
      <div className="site-footer__inner">
        <span className="site-footer__side">{t("footer.imprint")}</span>
        <span className="site-footer__side site-footer__side--right">
          {t("app.title")}
        </span>
      </div>
    </footer>
  );
}
