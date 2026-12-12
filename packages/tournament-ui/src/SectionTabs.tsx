import type { JSX } from "react";
import { CompactMenu } from "./CompactHeader.js";
import { useI18n } from "./I18nProvider.js";
import { useSelectedInView } from "./useSelectedInView.js";

interface SectionProps<View extends string> {
  items: ReadonlyArray<{ view: View; labelKey: string }>;
  activeView: View;
  onSelect: (view: View) => void;
}

const MOBILE_TABS = 3;

export function SectionTabs<View extends string>({ items, activeView, onSelect }: Readonly<SectionProps<View>>): JSX.Element {
  const { t, language } = useI18n();
  const strip = useSelectedInView<HTMLDivElement>(`${activeView}:${items.length}:${language}`);
  const links = items.map(({ view, labelKey }) => (
    <button key={view} type="button" aria-current={view === activeView ? "page" : undefined} onClick={() => onSelect(view)}>
      {t(labelKey)}
    </button>
  ));
  const current = items.slice(MOBILE_TABS).find(({ view }) => view === activeView);
  return (
    <nav className="tabbar sections" aria-label={t("nav.sections")}>
      <div className="sections__desktop" ref={strip}>{links}</div>
      <div className="sections__mobile">
        {links.slice(0, MOBILE_TABS)}
        {items.length > MOBILE_TABS && (
          <CompactMenu label={t("nav.more")} trigger={<span className="more">{t(current?.labelKey ?? "nav.more")}</span>}>
            {links.slice(MOBILE_TABS)}
          </CompactMenu>
        )}
      </div>
    </nav>
  );
}
