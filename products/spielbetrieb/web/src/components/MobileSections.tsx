import { useEffect, useRef, type JSX } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../i18n/I18nProvider.js";
import type { MainView, NavEntry, NavItem } from "../app/navigation.js";
import "./mobile-sections.css";

interface Props {
  items: NavEntry[];
  active: MainView;
  select: (view: MainView) => void;
}

const shortcuts = new Set<MainView>(["start", "teams", "training"]);

export function MobileSections({ items, active, select }: Readonly<Props>): JSX.Element {
  const { t } = useI18n();
  const sheet = useRef<HTMLDialogElement>(null);
  const single = items.filter((entry): entry is NavItem => "view" in entry);
  const main = single.filter(({ view }) => shortcuts.has(view));
  const grouped = items.filter((entry) => "items" in entry);
  const groups = [
    ...grouped.filter((entry) => entry.labelKey === "nav.groupInterclub"),
    { labelKey: "nav.club", items: single.filter(({ view }) => !shortcuts.has(view)) },
    ...grouped.filter((entry) => entry.labelKey !== "nav.groupInterclub"),
  ];

  useEffect(() => {
    const wide = matchMedia("(min-width: 74.01rem)");
    const close = () => sheet.current?.close();
    wide.addEventListener("change", close);
    window.addEventListener("hashchange", close);
    return () => {
      wide.removeEventListener("change", close);
      window.removeEventListener("hashchange", close);
    };
  }, []);

  const link = ({ view, labelKey }: NavItem) => (
    <button key={view} type="button" aria-current={view === active ? "page" : undefined} onClick={() => {
      sheet.current?.close();
      select(view);
    }}>
      {t(labelKey)}
    </button>
  );

  return (
    <>
      {main.map(link)}
      <button type="button" className="sections-menu" data-current={!shortcuts.has(active)}
        aria-haspopup="dialog" onClick={() => sheet.current?.showModal()}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 6h18M3 12h18M3 18h18" /></svg>
        {t("nav.menu")}
      </button>
      {createPortal(
        <dialog ref={sheet} className="sections-sheet" aria-labelledby="sections-title"
          onPointerDown={(event) => { if (event.target === event.currentTarget) sheet.current?.close(); }}>
          <div className="sections-sheet__body">
            <div className="sections-sheet__heading">
              <h2 id="sections-title">{t("nav.menu")}</h2>
              <button type="button" aria-label={t("start.close")} onClick={() => sheet.current?.close()}>
                <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 6 12 12M6 18 18 6" /></svg>
              </button>
            </div>
            <nav aria-label={t("nav.sections")}>
              {groups.map((group) => group.items.length > 0 && (
                <section key={group.labelKey}>
                  <h3>{t(group.labelKey)}</h3>
                  <div className="sections-sheet__links">{group.items.map(link)}</div>
                </section>
              ))}
            </nav>
          </div>
        </dialog>, document.body,
      )}
    </>
  );
}
