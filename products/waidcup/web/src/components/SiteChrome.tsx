/**
 * Header, Tab-Navigation und Footer der Waidcup-Seite im Look der Spielbetriebsseite (gleiche
 * CSS-Klassen aus @tcw/shared/styles/app.css); die Link-Buttons sind die gemeinsamen .tcw-btn.
 */
import type { JSX } from "react";
import {
  SiteHeader as SharedHeader,
  useI18n,
  useSelectedInView,
} from "@tcw/tournament-ui";

const DIRECTOR_PHONE = "41798500326";
import { NAV_ITEMS, type MainView } from "../app/navigation.js";
import { filterNavForViewport } from "../app/navFilter.js";
import { useIsMobile } from "../hooks/useIsMobile.js";

export function SiteHeader(): JSX.Element {
  const { t } = useI18n();
  return (
    <SharedHeader title={t("app.title")}>
      <div className="site-header__stack">
        <a
          className="tcw-btn header-partner"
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
          className="tcw-btn header-contact"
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
      </div>
    </SharedHeader>
  );
}

export function TabBar({
  activeView,
  onSelect,
}: Readonly<{
  activeView: MainView;
  onSelect: (view: MainView) => void;
}>): JSX.Element {
  const { t, language } = useI18n();
  const isMobile = useIsMobile();
  const items = filterNavForViewport(NAV_ITEMS, isMobile);
  const stripRef = useSelectedInView<HTMLDivElement>(
    `${activeView}:${items.length}:${language}`,
  );
  return (
    <nav className="tabbar" aria-label={t("nav.sections")}>
      <div ref={stripRef} className="container tabbar__inner">
        {items.map((item) => (
          <button
            key={item.view}
            type="button"
            className="tcw-tab tabbar__btn"
            aria-current={item.view === activeView ? "page" : undefined}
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
        <span className="site-footer__side site-footer__side--right">
          {t("app.title")}
        </span>
      </div>
    </footer>
  );
}
