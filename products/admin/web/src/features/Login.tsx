/**
 * Anmeldung: Passkey, Einladung oder Link für ein weiteres Gerät (#invite=… richtet hier einen Passkey ein) oder Anmeldelink
 * (#magic=…). Die Token stehen nur im Fragment, damit sie in keinem Serverlog landen.
 */
import { useEffect, useRef, useState, type JSX } from "react";
import { toErrorMessage } from "@tcw/shared";
import { authApi, passkeyLogin } from "../api/authClient.js";
import { ThemeSwitch } from "../components/ThemeSwitch.js";

function takeFragment(name: "invite" | "magic"): string | null {
  const match = new RegExp(`^#${name}=([A-Za-z0-9_-]+)$`).exec(window.location.hash);
  return match ? match[1]! : null;
}

function clearFragment(): void {
  window.history.replaceState(null, "", "/");
}

export function Login({ onLoggedIn }: Readonly<{ onLoggedIn: () => void }>): JSX.Element {
  const [invite] = useState(() => takeFragment("invite"));
  const [magic] = useState(() => takeFragment("magic"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // StrictMode ruft den Effekt zweimal auf; der Einmal-Link darf nur einmal eingelöst werden.
  const consumed = useRef(false);

  const attempt = async (action: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await action();
      onLoggedIn();
    } catch (e) {
      setError(toErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  // Token sofort aus der Adresse nehmen, auch wenn die Anmeldung danach scheitert: es steht im State.
  useEffect(() => {
    // Wie App.tsx prüfen: auch ein kaputtes Token muss aus der Adresse, sonst bleibt der Login stehen.
    if (/^#(invite|magic)=/.test(window.location.hash)) clearFragment();
    if (!magic || consumed.current) return;
    consumed.current = true;
    void attempt(() => authApi.consumeMagicLink(magic));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main className="login">
      <div className="login__head">
        <h1 className="admin-header__title">
          <img src="/logo-tcw.png" alt="" width={40} height={40} className="admin-header__logo" />{" "}
          TCW Admin
        </h1>
        <ThemeSwitch />
      </div>
      {invite && (
        <>
          <p>Lege für dieses Gerät einen Passkey an. Danach meldest du dich damit an, ohne Passwort.</p>
          <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void attempt(() => authApi.redeemInvite(invite))}>
            Passkey einrichten
          </button>
          <p className="hint">Schon eingerichtet? Dann einfach anmelden:</p>
        </>
      )}
      {/* Always offered: an invite link opened a second time must not be a dead end. */}
      <button type="button" className={invite ? "btn" : "btn btn--primary"} disabled={busy} onClick={() => void attempt(passkeyLogin)}>
        Mit Passkey anmelden
      </button>
      {error && <div className="msg msg--err" role="alert">{error}</div>}
      <p className="hint">
        Passkeys synchronisieren sich meist über iCloud-Schlüsselbund oder Google Passwortmanager auf deine anderen Geräte.
        Gerät verloren? Bitte eine Person mit Benutzerverwaltung um eine neue Einladung.
      </p>
    </main>
  );
}
