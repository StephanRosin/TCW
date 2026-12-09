/**
 * Mein Konto: eigene Passkeys (hinzufügen, Link für ein weiteres Gerät, entfernen) und alle eigenen
 * Sitzungen beenden. Hinzufügen, Link und Entfernen verlangen eine frische Anmeldung; der Browser fragt
 * dann den Passkey ab. Sitzungen beenden und Passkey entfernen machen einen offenen Link ungültig.
 */
import { useState, type JSX } from "react";
import { authApi } from "../api/authClient.js";
import { useAsync } from "../useAsync.js";
import { useMutation } from "../useMutation.js";
import { LoadError, StatusMessage } from "../components/Status.js";

const date = (iso: string | null): string => (iso ? new Date(iso).toLocaleString("de-CH") : "–");

export function AccountAdmin({ onSignedOut }: Readonly<{ onSignedOut: () => void }>): JSX.Element {
  const { data, loading, error, reload } = useAsync(authApi.passkeys);
  const { status, busy, run } = useMutation(reload);
  // Eigene Mutation ohne Neuladen: nach dem Beenden wäre die Passkey-Liste ein 401 und würde die Seite neu laden.
  const ending = useMutation();
  const [link, setLink] = useState<string | null>(null);

  const endAll = async (): Promise<void> => {
    if (!window.confirm("Alle Sitzungen beenden, auch auf diesem Gerät?")) return;
    await ending.run(async () => {
      await authApi.endAllSessions();
      onSignedOut();
    }, "Alle Sitzungen beendet.");
  };

  if (loading && !data) return <p>Lädt…</p>;
  if (error) return <LoadError text={error} onRetry={reload} />;

  return (
    <section>
      <h2>Passkeys</h2>
      <table className="grid">
        <thead>
          <tr><th>Angelegt</th><th>Zuletzt benutzt</th><th>Art</th><th><span className="sr-only">Aktionen</span></th></tr>
        </thead>
        <tbody>
          {(data ?? []).map((k) => (
            <tr key={k.id}>
              <td>{date(k.createdAt)}</td>
              <td>{date(k.lastUsedAt)}</td>
              <td>{k.deviceType === "multiDevice" ? "synchronisiert" : "nur ein Gerät"}</td>
              <td className="actions-cell">
                <button type="button" className="btn btn--danger" disabled={busy || (data ?? []).length < 2}
                  onClick={() => window.confirm(`Passkey vom ${date(k.createdAt)} entfernen? Mit ihm kann man sich danach nicht mehr anmelden.`)
                    && void run(() => authApi.removePasskey(k.id), "Passkey entfernt.")}>
                  Entfernen
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="toolbar toolbar--top-gap">
        <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void run(authApi.addPasskey, "Passkey hinzugefügt.")}>
          Passkey auf diesem Gerät hinzufügen
        </button>
        <button type="button" className="btn" disabled={busy}
          onClick={() => void run(async () => setLink(await authApi.deviceLink()), "Link erstellt.")}>
          Link für ein weiteres Gerät
        </button>
      </div>
      {link && (
        <div className="msg msg--ok">
          Diesen Link auf deinem anderen Gerät öffnen (15 Minuten gültig, nur einmal, nur jetzt sichtbar). Dort wird ein eigener Passkey angelegt.
          Nicht weitergeben: wer ihn öffnet, erhält Zugang zu deinem Konto.<br />
          <code>{link}</code>
        </div>
      )}
      <p className="hint">
        Synchronisierte Passkeys (Google-Konto in Chrome/Android, iCloud auf Apple-Geräten) funktionieren auf allen Geräten
        mit demselben Konto. Auf einem fremden PC geht auch „Mit Passkey anmelden“ und dann der QR-Code mit dem Handy.
      </p>
      <h2>Sitzungen</h2>
      <p>Eine Anmeldung gilt ein Jahr. Gerät verloren oder fremd angemeldet? Hier alle Sitzungen beenden; den Passkey des verlorenen Geräts oben entfernen.</p>
      <div className="toolbar">
        <button type="button" className="btn btn--danger" disabled={busy || ending.busy} onClick={() => void endAll()}>
          Alle meine Sitzungen beenden
        </button>
      </div>
      <StatusMessage status={ending.status} />
      <StatusMessage status={status} />
    </section>
  );
}
