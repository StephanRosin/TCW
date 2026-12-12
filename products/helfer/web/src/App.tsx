import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import { CompactHeader, useI18n } from "@tcw/tournament-ui";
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
  const [link, setLink] = useState(readLink);
  const [tab, setTab] = useState<Tab>(() => tabOf(location.pathname));
  const [data, setData] = useState<{ persons: PersonChoice[]; events: MemberEvent[] } | null>(null);
  const [teams, setTeams] = useState<{ person: PersonChoice; team: MemberTeam }[]>([]);
  const [teamsLoading, setTeamsLoading] = useState(false);
  const [teamsStale, setTeamsStale] = useState(false);
  const [siteKey, setSiteKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Own state: load() clears error, but the config is fetched only once.
  const [configFailed, setConfigFailed] = useState(false);
  // Each load() gets a number; an answer that is no longer the latest changes nothing.
  const latest = useRef(0);

  const load = useCallback((): Promise<void> => {
    const run = ++latest.current;
    setError(null);
    setTeamsLoading(true);
    return api.events().then(async (d) => {
      if (run !== latest.current) return;
      setData(d);
      if (d.persons.length === 0) {
        setTeams([]);
        setTeamsStale(false);
        setTeamsLoading(false);
        return;
      }
      const found = await Promise.allSettled(d.persons.map(async (person) => ({ person, team: (await api.team(person.id)).team })));
      if (run !== latest.current) return;
      const partialFailure = found.some((r) => r.status === "rejected");
      // Keep fulfilled teams; on partial failure mark the forecast as stale and offer reload.
      setTeams(found.flatMap((r) => (r.status === "fulfilled" && r.value.team !== null ? [{ person: r.value.person, team: r.value.team }] : [])));
      setTeamsStale(partialFailure);
      setTeamsLoading(false);
      if (partialFailure) setError("app.teamError");
    }, () => {
      if (run === latest.current) {
        setTeamsLoading(false);
        setTeamsStale(true);
        setError("app.loadError");
      }
    }).catch((e: unknown) => {
      console.error(e);
      if (run === latest.current) {
        setTeamsLoading(false);
        setTeamsStale(true);
        setError("app.loadError");
      }
    });
  }, []);
  useEffect(() => {
    void load();
    void api.config().then((c) => setSiteKey(c.turnstileSiteKey), (e: unknown) => { console.error(e); setConfigFailed(true); });
    const onPop = (): void => setTab(tabOf(location.pathname));
    // A second mail link on the same path only changes the part after "#": no reload, so pick it up here.
    const onHash = (): void => {
      const next = readLink();
      if (next?.token) setLink(next);
    };
    addEventListener("popstate", onPop);
    addEventListener("hashchange", onHash);
    return () => { removeEventListener("popstate", onPop); removeEventListener("hashchange", onHash); };
  }, [load]);
  useEffect(() => {
    document.title = t("app.documentTitle");
  }, [t]);

  const go = (next: Tab): void => {
    if (link) { location.assign(PATHS[next]); return; }
    history.pushState(null, "", PATHS[next]);
    setTab(next);
    if (next === "events" || next === "team") void load();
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
    if (link) return <LinkPage key={link.token} purpose={link.purpose} token={link.token} />;
    const toEvents = (): void => { go("events"); setTimeout(() => document.querySelector<HTMLElement>("h1")?.focus()); };
    const onForget = (): void => { setTeams([]); setTeamsStale(false); go("events"); };
    if (tab === "einsaetze") {
      return <My siteKey={siteKey} onForget={onForget} onEvents={toEvents} onSync={load} />;
    }
    if (tab === "team") {
      if (!data) return error ? null : <div className="skeleton" aria-busy="true" />;
      // Direct /team without a verified device leads straight to the device-verification entry.
      if (persons.length === 0) return <My siteKey={siteKey} onForget={onForget} onEvents={toEvents} onSync={load} />;
      if (teamsLoading && teams.length === 0) return <div className="skeleton" aria-busy="true" />;
      return <Team teams={teams} loading={teamsLoading} stale={teamsStale} onRetry={() => void load()} />;
    }
    if (data) return <Events events={data.events} persons={persons} siteKey={siteKey} reload={() => void load()} />;
    return error ? null : <div className="skeleton" aria-busy="true" />;
  };
  const years = new Set(data?.events.flatMap((event) => event.days.map(({ day }) => day.slice(0, 4))));
  const season = years.size === 1 ? [...years][0] : undefined;
  const helpLinks = (
    <>
      <a href={`/anleitung/kurz-${language}.pdf`} target="_blank" rel="noopener" title={t("help.pdf")}>
        {t("help.short")} <span className="tcw-btn__icon" aria-hidden="true">↗</span><span className="sr">{` (${t("help.pdf")})`}</span>
      </a>
      <a href={`/anleitung/handbuch-${language}.pdf`} target="_blank" rel="noopener" title={t("help.pdf")}>
        {t("help.handbook")} <span className="tcw-btn__icon" aria-hidden="true">↗</span><span className="sr">{` (${t("help.pdf")})`}</span>
      </a>
    </>
  );
  return (
    <div id="main">
      <CompactHeader help>{helpLinks}</CompactHeader>
      <main className="content">
        <div className="season">
          <div>
            {season && <div className="season__year">{t("app.season", { year: season })}</div>}
            <h1 tabIndex={-1}>{t("app.title")}</h1>
          </div>
          <nav className="season__tabs" aria-label={t("nav.label")}>
            {tabs.map((t) => (
              <a key={t.id} href={PATHS[t.id]} aria-current={!link && tab === t.id ? "page" : undefined}
                onClick={(e) => {
                  // Ctrl/Cmd/Shift/middle click keep the browser's own meaning (new tab, new window).
                  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                  e.preventDefault();
                  go(t.id);
                }}>{t.label}</a>
            ))}
          </nav>
        </div>
        {first && (
          <section className="greeting-card glass">
            {initials && <span className="avatar" aria-hidden="true">{initials}</span>}
            <div className="greeting-card__who">
              <h2 className="greeting" tabIndex={-1}>{t("app.hello", { name: first })}</h2>
              <p className="greeting__sub">{t(persons.length > 1 ? "app.knownAsPlural" : "app.knownAs", { names: persons.map((p) => p.label).join(", ") })}</p>
            </div>
            {tab === "events" && !teamsLoading && ownTeams.map((team) => (
              <div key={team.id} className="greeting-card__team">
                <span className="greeting-card__team-name">{team.name}</span>
                <PointsMeter team={team} />
              </div>
            ))}
          </section>
        )}
        {error && <Message kind="error">{t(error)}</Message>}
        {configFailed && <Message kind="error">{t("app.configError")}</Message>}
        {content()}
      </main>
    </div>
  );
}
