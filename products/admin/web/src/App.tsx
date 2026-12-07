/**
 * Zentraler TCW-Admin: Anmeldung per Passkey, danach die Reiter, die die Rechte erlauben.
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { ApiError } from "./api/adminClient.js";
import { authApi, canRead, canWrite, type Me } from "./api/authClient.js";
import { TeamsAdmin } from "./features/TeamsAdmin.js";
import { PlayersAdmin } from "./features/PlayersAdmin.js";
import { TrainingAdmin } from "./features/TrainingAdmin.js";
import { RankingAdmin } from "./features/RankingAdmin.js";
import { TournamentsAdmin } from "./features/TournamentsAdmin.js";
import { ActionsAdmin } from "./features/ActionsAdmin.js";
import { SettingsAdmin } from "./features/SettingsAdmin.js";
import { PersonsAdmin } from "./features/PersonsAdmin.js";
import { HelferPlanner } from "./features/HelferPlanner.js";
import { UsersAdmin } from "./features/UsersAdmin.js";
import { AccountAdmin } from "./features/AccountAdmin.js";
import { Login } from "./features/Login.js";
import { ThemeSwitch } from "./components/ThemeSwitch.js";

interface Tab {
  key: string;
  label: string;
  visible: (me: Me) => boolean;
  render: (me: Me, signedOut: () => void) => JSX.Element;
}

const ic = (me: Me): boolean => canRead(me.permissions, "ic_teams");

const TABS: Tab[] = [
  { key: "teams", label: "Teams", visible: ic, render: () => <TeamsAdmin /> },
  { key: "players", label: "Spieler", visible: ic, render: () => <PlayersAdmin /> },
  { key: "training", label: "Trainingsraster", visible: ic, render: () => <TrainingAdmin /> },
  { key: "ranking", label: "Klassierungen", visible: ic, render: () => <RankingAdmin /> },
  { key: "tournaments", label: "Turniere", visible: ic, render: () => <TournamentsAdmin /> },
  { key: "anzeige", label: "Anzeige", visible: ic, render: () => <SettingsAdmin /> },
  { key: "actions", label: "Aktionen", visible: ic, render: () => <ActionsAdmin /> },
  { key: "persons", label: "Personen", visible: (me) => canRead(me.permissions, "persons"), render: (me) => <PersonsAdmin editable={canWrite(me.permissions, "persons")} /> },
  { key: "helfer", label: "Helfer", visible: (me) => canRead(me.permissions, "helfer"), render: (me) => <HelferPlanner editable={canWrite(me.permissions, "helfer")} /> },
  { key: "users", label: "Benutzer", visible: (me) => canRead(me.permissions, "users"), render: (me) => <UsersAdmin permissions={me.permissions} myId={me.userId} /> },
  { key: "account", label: "Mein Konto", visible: () => true, render: (_me, signedOut) => <AccountAdmin onSignedOut={signedOut} /> },
];

export function App(): JSX.Element {
  // undefined = still checking, null = not logged in
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    authApi.me().then(setMe, (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) setMe(null);
      else setError(e instanceof Error ? e.message : String(e));
    });
  }, []);
  useEffect(load, [load]);

  if (error) return <div className="msg msg--err">{error}</div>;
  if (me === undefined) return <p>Lädt…</p>;
  // An invite or login link in the fragment always goes to the login screen first.
  if (me === null || /^#(invite|magic)=/.test(window.location.hash)) return <Login onLoggedIn={load} />;

  const tabs = TABS.filter((tab) => tab.visible(me));
  const activeTab = tabs.find((tab) => tab.key === active) ?? tabs[0]!;
  const logout = (): void => void authApi.logout().finally(load);

  return (
    <div>
      <header className="admin-header">
        <h1 className="admin-header__title">
          <img src="/logo-tcw.png" alt="" className="admin-header__logo" />{" "}
          TCW Admin
        </h1>
        <div className="admin-header__user">
          <span>{me.displayName}</span>
          <button type="button" className="btn" onClick={logout}>Abmelden</button>
          <ThemeSwitch />
        </div>
      </header>
      <nav className="admin-tabs" role="tablist">
        {tabs.map((tab) => (
          <button key={tab.key} type="button" className="tcw-tab" role="tab" aria-selected={tab.key === activeTab.key} onClick={() => setActive(tab.key)}>
            {tab.label}
          </button>
        ))}
      </nav>
      <main className="admin-main">{activeTab.render(me, load)}</main>
    </div>
  );
}
