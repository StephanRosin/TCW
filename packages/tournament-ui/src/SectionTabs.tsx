import type { JSX, ReactNode } from "react";
import { CompactMenu } from "./CompactHeader.js";
import { useI18n } from "./I18nProvider.js";
import { useSelectedInView } from "./useSelectedInView.js";
import { useSwipeTabs } from "./useSwipeTabs.js";

export interface SectionItem<View extends string> {
  view: View;
  labelKey: string;
}

/** A heading that opens a menu of sections on wide screens; phones list its items one by one. */
export interface SectionGroup<View extends string> {
  labelKey: string;
  items: ReadonlyArray<SectionItem<View>>;
}

export type SectionEntry<View extends string> = SectionItem<View> | SectionGroup<View>;

interface SectionProps<View extends string> {
  items: ReadonlyArray<SectionEntry<View>>;
  activeView: View;
  mobile?: ReactNode;
  animateSwipe?: boolean;
  onSelect: (view: View) => void;
}

const MOBILE_TABS = 3;

const isGroup = <View extends string>(entry: SectionEntry<View>): entry is SectionGroup<View> => "items" in entry;

export function SectionTabs<View extends string>({ items, activeView, onSelect, mobile, animateSwipe }: Readonly<SectionProps<View>>): JSX.Element {
  const { t, language } = useI18n();
  const flat = items.flatMap((entry) => (isGroup(entry) ? entry.items : [entry]));
  const strip = useSelectedInView<HTMLDivElement>(`${activeView}:${flat.length}:${language}`);
  useSwipeTabs(flat.map(({ view }) => view), activeView, onSelect, animateSwipe);
  const link = ({ view, labelKey }: SectionItem<View>): JSX.Element => (
    <button key={view} type="button" aria-current={view === activeView ? "page" : undefined} onClick={() => onSelect(view)}>
      {t(labelKey)}
    </button>
  );
  const links = flat.map(link);
  const current = flat.slice(MOBILE_TABS).find(({ view }) => view === activeView);
  return (
    <nav className="tabbar sections" aria-label={t("nav.sections")}>
      <div className="sections__desktop" ref={strip}>
        {items.map((entry) =>
          isGroup(entry) ? (
            entry.items.length > 0 && (
              <CompactMenu key={entry.labelKey} label={t(entry.labelKey)} trigger={<span className="more">{t(entry.labelKey)}</span>}>
                {entry.items.map(link)}
              </CompactMenu>
            )
          ) : (
            link(entry)
          ),
        )}
      </div>
      <div className="sections__mobile">
        {mobile ?? (<>
          {links.slice(0, MOBILE_TABS)}
          {flat.length > MOBILE_TABS && (
            <CompactMenu label={t("nav.more")} trigger={<span className="more">{t(current?.labelKey ?? "nav.more")}</span>}>
              {links.slice(MOBILE_TABS)}
            </CompactMenu>
          )}
        </>)}
      </div>
    </nav>
  );
}
