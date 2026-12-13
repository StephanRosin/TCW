/**
 * Zentraler TCW-Admin: Anmeldung per Passkey, danach die Reiter, die die Rechte erlauben.
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { toErrorMessage } from "@tcw/shared";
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
import { HelferAttendance } from "./features/HelferAttendance.js";
import { Helfer } from "./features/Helfer.js";
import { UsersAdmin } from "./features/UsersAdmin.js";
import { AccountAdmin } from "./features/AccountAdmin.js";
import { Login } from "./features/Login.js";
import { ThemeSwitch } from "./components/ThemeSwitch.js";
import { LoadError } from "./components/Status.js";

interface Tab {
  key: string;
  label: string;
  visible: (me: Me) => boolean;
  render: (me: Me, signedOut: () => void) => JSX.Element;
}

const ic = (me: Me): boolean => canRead(me.permissions, "ic_teams");
const icWrite = (me: Me): boolean => canWrite(me.permissions, "ic_teams");

const TABS: Tab[] = [
  { key: "teams", label: "Teams", visible: ic, render: (me) => <TeamsAdmin editable={icWrite(me)} /> },
  { key: "players", label: "Spieler", visible: ic, render: (me) => <PlayersAdmin editable={icWrite(me)} /> },
  { key: "training", label: "Trainingsraster", visible: ic, render: (me) => <TrainingAdmin editable={icWrite(me)} /> },
  { key: "ranking", label: "Klassierungen", visible: ic, render: (me) => <RankingAdmin editable={icWrite(me)} /> },
  { key: "tournaments", label: "Turniere", visible: ic, render: (me) => <TournamentsAdmin editable={icWrite(me)} /> },
  { key: "anzeige", label: "Anzeige", visible: ic, render: (me) => <SettingsAdmin editable={icWrite(me)} /> },
  { key: "actions", label: "Aktionen", visible: ic, render: (me) => <ActionsAdmin editable={icWrite(me)} /> },
  { key: "persons", label: "Personen", visible: (me) => canRead(me.permissions, "persons"), render: (me) => <PersonsAdmin editable={canWrite(me.permissions, "persons")} /> },
  { key: "helfer", label: "Helfer", visible: (me) => canRead(me.permissions, "helfer"), render: (me) => <Helfer editable={canWrite(me.permissions, "helfer")} /> },
  { key: "users", label: "Benutzer", visible: (me) => canRead(me.permissions, "users"), render: (me) => <UsersAdmin permissions={me.permissions} myId={me.userId} /> },
  { key: "account", label: "Mein Konto", visible: () => true, render: (_me, signedOut) => <AccountAdmin onSignedOut={signedOut} /> },
];

export function App(): JSX.Element {
  // undefined = still checking, null = not logged in
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  // The active tab lives in the URL fragment (#players), so reload and back keep it.
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const follow = (): void => setHash(window.location.hash);
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    authApi.me().then(setMe, (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) setMe(null);
      else setError(e instanceof Error ? e.message : String(e));
    });
  }, []);
  useEffect(load, [load]);

  if (error) return <LoadError text={error} onRetry={load} />;
  if (me === undefined) return <p>Lädt…</p>;
  // An invite or login link in the fragment always goes to the login screen first.
  if (me === null || /^#(invite|magic)=/.test(window.location.hash)) return <Login onLoggedIn={load} />;

  if (/^#helfer\/praesenz(?:\/\d{4}(?:\/\d+)?)?$/.test(hash) && canRead(me.permissions, "helfer")) {
    return <HelferAttendance hash={hash} editable={canWrite(me.permissions, "helfer")} />;
  }

  const tabs = TABS.filter((tab) => tab.visible(me));
  const activeTab = tabs.find((tab) => `#${tab.key}` === hash) ?? tabs[0]!;
  const logout = (): void => {
    setLogoutError(null);
    void authApi.logout().then(load, (e: unknown) => setLogoutError(`Abmelden fehlgeschlagen: ${toErrorMessage(e)}`));
  };

  return (
    <div>
      <header className="admin-header">
        <h1 className="admin-header__title">
          <img src="/logo-tcw.png" alt="" width={40} height={40} className="admin-header__logo" />{" "}
          TCW Admin
        </h1>
        <div className="admin-header__user">
          <span>{me.displayName}</span>
          <button type="button" className="btn" onClick={logout}>Abmelden</button>
          <ThemeSwitch />
        </div>
      </header>
      <nav className="admin-tabs" aria-label="Bereiche">
        {tabs.map((tab) => (
          <a key={tab.key} href={`#${tab.key}`} className="tcw-tab" aria-current={tab.key === activeTab.key ? "page" : undefined}>
            {tab.label}
          </a>
        ))}
      </nav>
      {logoutError && <div className="msg msg--err" role="alert">{logoutError}</div>}
      <main className="admin-main">{activeTab.render(me, load)}</main>
    </div>
  );
}
