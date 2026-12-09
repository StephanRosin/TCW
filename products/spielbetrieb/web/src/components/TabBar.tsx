/**
 * Hauptnavigation als sticky Tableiste (ohne Full Page Reload via Hash).
 */
import type { JSX } from "react";
import { type MainView, type NavItem } from "../app/navigation.js";
import { useI18n } from "../i18n/I18nProvider.js";
import { useSelectedInView } from "@tcw/tournament-ui";

interface TabBarProps {
  items: ReadonlyArray<NavItem>;
  activeView: MainView;
  onSelect: (view: MainView) => void;
}

export function TabBar({ items, activeView, onSelect }: Readonly<TabBarProps>): JSX.Element {
  const { t, language } = useI18n();
  const stripRef = useSelectedInView<HTMLDivElement>(`${activeView}:${items.length}:${language}`);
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
