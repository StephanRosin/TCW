import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import { SiteHeader, useI18n } from "@tcw/tournament-ui";
import { api, type MemberEvent, type MemberTeam, type PersonChoice } from "./api.js";
import { Events } from "./Events.js";
import { LinkPage } from "./LinkPage.js";
import { My } from "./My.js";
import { PointsMeter, Team } from "./Team.js";
import { Message } from "./ui.js";

type Tab = "events" | "einsaetze" | "team";
const PATHS: Record<Tab, string> = { events: "/", einsaetze: "/einsaetze", team: "/team" };
const tabOf = (path: string): Tab => (Object.keys(PATHS) as Tab[]).find((t) => PATHS[t] === path) ?? "events";

/** A link from a mail: /link/<purpose>#<token>. The token leaves the address bar at once (history, screenshots). */
function readLink(): { purpose: string; token: string } | null {
  const match = /^\/link\/([a-z_]+)$/.exec(location.pathname);
  if (!match) return null;
  const token = location.hash.slice(1);
  history.replaceState(null, "", location.pathname);
  return { purpose: match[1]!, token };
}

export function App(): JSX.Element {
  const { t, language } = useI18n();
  const [link] = useState(readLink);
  const [tab, setTab] = useState<Tab>(() => tabOf(location.pathname));
  const [data, setData] = useState<{ persons: PersonChoice[]; events: MemberEvent[] } | null>(null);
  const [teams, setTeams] = useState<{ person: PersonChoice; team: MemberTeam }[]>([]);
  const [siteKey, setSiteKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Own state: load() clears error, but the config is fetched only once.
  const [configFailed, setConfigFailed] = useState(false);
  // Each load() gets a number; an answer that is no longer the latest changes nothing.
  const latest = useRef(0);

  const load = useCallback((): void => {
    const run = ++latest.current;
    setError(null);
    api.events().then(async (d) => {
      if (run !== latest.current) return;
      setData(d);
      const found = await Promise.allSettled(d.persons.map(async (person) => ({ person, team: (await api.team(person.id)).team })));
      if (run !== latest.current) return;
      // A failed team shows a notice; the teams that did load stay.
      setTeams(found.flatMap((r) => (r.status === "fulfilled" && r.value.team !== null ? [{ person: r.value.person, team: r.value.team }] : [])));
      if (found.some((r) => r.status === "rejected")) setError("app.teamError");
    }, () => { if (run === latest.current) setError("app.loadError"); }).catch((e: unknown) => {
      console.error(e);
      if (run === latest.current) setError("app.loadError");
    });
  }, []);
  useEffect(() => {
    load();
    void api.config().then((c) => setSiteKey(c.turnstileSiteKey), (e: unknown) => { console.error(e); setConfigFailed(true); });
    const onPop = (): void => setTab(tabOf(location.pathname));
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, [load]);
  useEffect(() => {
    document.title = t("app.documentTitle");
  }, [t]);

  const go = (next: Tab): void => {
    if (link) { location.href = PATHS[next]; return; }
    history.pushState(null, "", PATHS[next]);
    setTab(next);
    if (next === "events") load();
  };
  const persons = data?.persons ?? [];
  const first = persons.length > 0 && !link ? persons.map((p) => p.label.split(" ")[0]).join(", ") : null;
  const initials = persons.length === 1 ? persons[0]!.label.split(" ").map((w) => w[0]).slice(0, 2).join("").toUpperCase() : null;
  // Several persons of one team show its points once.
  const ownTeams = [...new Map(teams.map((x) => [x.team.id, x.team])).values()];
  const tabs: { id: Tab; label: string }[] = [
    { id: "events", label: t("nav.events") },
    { id: "einsaetze", label: t("nav.mine") },
    ...(teams.length > 0 ? [{ id: "team" as const, label: t("nav.team") }] : []),
  ];

  const content = (): JSX.Element | null => {
    if (link) return <LinkPage purpose={link.purpose} token={link.token} />;
    if (tab === "einsaetze") {
      // The button that switched is gone with the page: focus the page heading, as Sheet does.
      const toEvents = (): void => { go("events"); setTimeout(() => document.querySelector<HTMLElement>("h1")?.focus()); };
      return <My onForget={() => { setTeams([]); go("events"); }} onEvents={toEvents} />;
    }
    if (tab === "team" && teams.length > 0) return <Team teams={teams} />;
    if (data) return <Events events={data.events} persons={persons} siteKey={siteKey} reload={load} />;
    return error ? null : <div className="skeleton" aria-busy="true" />;
  };
  // The phone's help menu closes on Escape and after a guide was opened (native <details> does neither).
  const helpMenu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const menu = helpMenu.current;
    if (!menu) return;
    const onKey = (e: KeyboardEvent): void => { if (e.key === "Escape") menu.open = false; };
    const onClick = (e: MouseEvent): void => { if ((e.target as HTMLElement).closest("a")) menu.open = false; };
    menu.addEventListener("keydown", onKey);
    menu.addEventListener("click", onClick);
    return () => { menu.removeEventListener("keydown", onKey); menu.removeEventListener("click", onClick); };
  }, []);
  const helpLinks = (
    <>
      <a className="tcw-btn" href={`/anleitung/kurz-${language}.pdf`} target="_blank" rel="noopener" title={t("help.pdf")}>
        {t("help.short")} <span className="tcw-btn__icon" aria-hidden="true">↗</span><span className="sr">{` (${t("help.pdf")})`}</span>
      </a>
      <a className="tcw-btn" href={`/anleitung/handbuch-${language}.pdf`} target="_blank" rel="noopener" title={t("help.pdf")}>
        {t("help.handbook")} <span className="tcw-btn__icon" aria-hidden="true">↗</span><span className="sr">{` (${t("help.pdf")})`}</span>
      </a>
    </>
  );
  return (
    <>
      <div id="main">
        <SiteHeader title={t("app.title")}>
          {/* Desktop: both guides stacked; phone: one "Hilfe" menu, so the header leaves room for the events. */}
          <div className="site-header__stack help-links">{helpLinks}</div>
          <details className="help-menu" ref={helpMenu}>
            <summary className="tcw-btn"><span className="help-mark" aria-hidden="true">?</span>{t("help.menu")}</summary>
            <div className="help-menu__panel">{helpLinks}</div>
          </details>
        </SiteHeader>
        <main className="content">
          {/* Below the h1 in the shared header; Sheet returns focus here when its opener is gone. Without a name only for screen readers. */}
          {first ? (
            <section className="greeting-card glass">
              {initials && <span className="avatar" aria-hidden="true">{initials}</span>}
              <div className="greeting-card__who">
                <h2 className="greeting" tabIndex={-1}>{t("app.hello", { name: first })}</h2>
                <p className="greeting__sub">{t("app.knownAs", { names: persons.map((p) => p.label).join(", ") })}</p>
              </div>
              {tab === "events" && ownTeams.map((team) => (
                <div key={team.id} className="greeting-card__team">
                  <span className="greeting-card__team-name">{team.name}</span>
                  <PointsMeter team={team} />
                </div>
              ))}
            </section>
          ) : <h2 className="sr" tabIndex={-1}>{t("app.title")}</h2>}
          {error && <Message kind="error">{t(error)}</Message>}
          {configFailed && <Message kind="error">{t("app.configError")}</Message>}
          {content()}
        </main>
      </div>
      <nav className="bottom-nav" aria-label={t("nav.label")}>
        {tabs.map((t) => (
          <a key={t.id} href={PATHS[t.id]} className="tcw-tab" aria-current={!link && tab === t.id ? "page" : undefined}
            onClick={(e) => {
              // Ctrl/Cmd/Shift/middle click keep the browser's own meaning (new tab, new window).
              if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              go(t.id);
            }}>{t.label}</a>
        ))}
      </nav>
    </>
  );
}
