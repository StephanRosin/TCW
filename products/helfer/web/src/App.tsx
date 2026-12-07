import { useCallback, useEffect, useState, type JSX } from "react";
import { api, type MemberEvent, type MemberTeam, type PersonChoice } from "./api.js";
import { Events } from "./Events.js";
import { LinkPage } from "./LinkPage.js";
import { My } from "./My.js";
import { Team } from "./Team.js";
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
  const [link] = useState(readLink);
  const [tab, setTab] = useState<Tab>(() => tabOf(location.pathname));
  const [data, setData] = useState<{ persons: PersonChoice[]; events: MemberEvent[] } | null>(null);
  const [teams, setTeams] = useState<{ person: PersonChoice; team: MemberTeam }[]>([]);
  const [siteKey, setSiteKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback((): void => {
    api.events().then(async (d) => {
      setData(d);
      const found = await Promise.all(d.persons.map(async (person) => ({ person, team: (await api.team(person.id).catch(() => ({ team: null }))).team })));
      setTeams(found.filter((t): t is { person: PersonChoice; team: MemberTeam } => t.team !== null));
    }, () => setError("Die Einsätze konnten nicht geladen werden. Bitte die Seite neu laden."));
  }, []);
  useEffect(() => {
    load();
    void api.config().then((c) => setSiteKey(c.turnstileSiteKey), () => undefined);
    const onPop = (): void => setTab(tabOf(location.pathname));
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, [load]);

  const go = (next: Tab): void => {
    if (link) { location.href = PATHS[next]; return; }
    history.pushState(null, "", PATHS[next]);
    setTab(next);
    if (next === "events") load();
  };
  const persons = data?.persons ?? [];
  const first = persons.length === 1 ? persons[0]!.label.split(" ")[0] : null;
  const tabs: { id: Tab; label: string }[] = [
    { id: "events", label: "Events" },
    { id: "einsaetze", label: "Meine Einsätze" },
    ...(teams.length > 0 ? [{ id: "team" as const, label: "Mein Team" }] : []),
  ];

  const content = (): JSX.Element | null => {
    if (link) return <LinkPage purpose={link.purpose} token={link.token} />;
    if (tab === "einsaetze") return <My onForget={() => { setTeams([]); load(); go("events"); }} />;
    if (tab === "team" && teams.length > 0) return <Team teams={teams} />;
    if (data) return <Events events={data.events} persons={persons} siteKey={siteKey} reload={load} />;
    return error ? null : <div className="skeleton" aria-busy="true" />;
  };
  return (
    <>
      <div id="main">
        <header className="header">
          <img src="/logo-tcw.png" alt="" className="header__logo" width="40" height="40" />
          <div>
            <h1 className="header__title" tabIndex={-1}>{first ? `Hallo ${first}` : "TCW Helfer"}</h1>
            {persons.length > 0 && !link && <p className="header__sub">Dieses Gerät kennt dich als {persons.map((p) => p.label).join(", ")}</p>}
          </div>
        </header>
        <main className="content">
          {error && <Message kind="error">{error}</Message>}
          {content()}
        </main>
      </div>
      <nav className="bottom-nav" aria-label="Hauptnavigation">
        {tabs.map((t) => (
          <a key={t.id} href={PATHS[t.id]} className="tcw-tab" aria-current={!link && tab === t.id ? "page" : undefined}
            onClick={(e) => { e.preventDefault(); go(t.id); }}>{t.label}</a>
        ))}
      </nav>
    </>
  );
}
