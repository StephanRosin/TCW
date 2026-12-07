/**
 * Header, Tab-Navigation und Footer der Waidcup-Seite im Look der Spielbetriebsseite (gleiche
 * CSS-Klassen aus @tcw/shared/styles/app.css); die Link-Buttons sind die gemeinsamen .tcw-btn.
 */
import type { JSX } from "react";
import { LanguageSwitch, ThemeSwitch, useI18n } from "@tcw/tournament-ui";

const DIRECTOR_PHONE = "41798500326";
import { NAV_ITEMS, type MainView } from "../app/navigation.js";
import { filterNavForViewport } from "../app/navFilter.js";
import { useIsMobile } from "../hooks/useIsMobile.js";

export function SiteHeader(): JSX.Element {
  const { t } = useI18n();
  return (
    <header className="site-header">
      <div className="container">
        <div className="site-header__top">
          <div className="brand">
            <img className="brand__logo" src="/logo-tcw.png" alt="TC Waidberg" />
            <div>
              <div className="brand__eyebrow">TC Waidberg</div>
              <div className="brand__title">{t("app.title")}</div>
            </div>
          </div>
          <div className="site-header__controls">
            <a
              className="tcw-btn header-partner"
              href="https://www.stadt-zuerich.ch/de/stadtleben/sport-und-erholung.html"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Stadt Zürich – Sport und Erholung"
            >
              <span className="wc-mask-icon header-partner__logo" aria-hidden="true" />
            </a>
            <a
              className="tcw-btn header-contact"
              href={`https://wa.me/${DIRECTOR_PHONE}?text=${encodeURIComponent(t("app.contactMessage"))}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span className="wc-mask-icon header-contact__icon" aria-hidden="true" />
              <span>{t("app.contactDirector")}</span>
            </a>
            <div className="site-header__switches">
              <LanguageSwitch />
              <ThemeSwitch />
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}

export function TabBar({
  activeView,
  onSelect,
}: Readonly<{
  activeView: MainView;
  onSelect: (view: MainView) => void;
}>): JSX.Element {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const items = filterNavForViewport(NAV_ITEMS, isMobile);
  return (
    <nav className="tabbar" aria-label={t("nav.sections")}>
      <div className="container tabbar__inner" role="tablist">
        {items.map((item) => (
          <button
            key={item.view}
            type="button"
            role="tab"
            className="tcw-tab tabbar__btn"
            aria-selected={item.view === activeView}
            onClick={() => onSelect(item.view)}
          >
            {t(item.labelKey)}
          </button>
        ))}
      </div>
    </nav>
  );
}

export function SiteFooter(): JSX.Element {
  const { t } = useI18n();
  return (
    <footer className="site-footer">
      <div className="site-footer__inner">
        <span className="site-footer__side">{t("footer.imprint")}</span>
        <span className="site-footer__side site-footer__side--right">{t("app.title")}</span>
      </div>
    </footer>
  );
}
