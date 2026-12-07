/**
 * Mein Konto: eigene Passkeys (hinzufügen, entfernen) und alle eigenen Sitzungen beenden.
 * Hinzufügen und Entfernen verlangen eine frische Anmeldung; der Browser fragt dann den Passkey ab.
 */
import type { JSX } from "react";
import { authApi } from "../api/authClient.js";
import { useAsync } from "../useAsync.js";
import { useMutation } from "../useMutation.js";
import { StatusMessage } from "../components/Status.js";

const date = (iso: string | null): string => (iso ? new Date(iso).toLocaleString("de-CH") : "–");

export function AccountAdmin({ onSignedOut }: Readonly<{ onSignedOut: () => void }>): JSX.Element {
  const { data, loading, error, reload } = useAsync(authApi.passkeys);
  const { status, busy, run } = useMutation(reload);

  const endAll = async (): Promise<void> => {
    if (!window.confirm("Alle Sitzungen beenden, auch auf diesem Gerät?")) return;
    await run(authApi.endAllSessions, "Alle Sitzungen beendet.");
    onSignedOut();
  };

  if (loading) return <p>Lädt…</p>;
  if (error) return <div className="msg msg--err">{error}</div>;

  return (
    <section>
      <h2>Passkeys</h2>
      <table className="grid">
        <thead>
          <tr><th>Angelegt</th><th>Zuletzt benutzt</th><th>Art</th><th /></tr>
        </thead>
        <tbody>
          {(data ?? []).map((k) => (
            <tr key={k.id}>
              <td>{date(k.createdAt)}</td>
              <td>{date(k.lastUsedAt)}</td>
              <td>{k.deviceType === "multiDevice" ? "synchronisiert" : "nur ein Gerät"}</td>
              <td className="actions-cell">
                <button type="button" className="btn btn--danger" disabled={busy || (data ?? []).length < 2}
                  onClick={() => void run(() => authApi.removePasskey(k.id), "Passkey entfernt.")}>
                  Entfernen
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="toolbar toolbar--top-gap">
        <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void run(authApi.addPasskey, "Passkey hinzugefügt.")}>
          Passkey hinzufügen
        </button>
      </div>
      <h2>Sitzungen</h2>
      <p>Eine Anmeldung gilt ein Jahr. Gerät verloren oder fremd angemeldet? Hier alle Sitzungen beenden; den Passkey des verlorenen Geräts oben entfernen.</p>
      <div className="toolbar">
        <button type="button" className="btn btn--danger" disabled={busy} onClick={() => void endAll()}>
          Alle meine Sitzungen beenden
        </button>
      </div>
      <StatusMessage status={status} />
    </section>
  );
}
