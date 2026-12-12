/**
 * Anzeige-Einstellungen: steuert die Sichtbarkeit einzelner Tabs der
 * öffentlichen Seite (Trainingsplan, Spieltermine) und die App-Knöpfe der Startseite.
 */
import { useEffect, useState, type JSX } from "react";
import type { SiteSettings } from "@tcw/shared";
import { adminApi } from "../api/adminClient.js";
import { useAsync } from "../useAsync.js";
import { useMutation } from "../useMutation.js";
import { LoadError, StatusMessage } from "../components/Status.js";

const FLAGS: ReadonlyArray<[keyof SiteSettings, string]> = [
  ["showTraining", "Trainingsplan anzeigen"],
  ["showMatches", "Spieltermine anzeigen"],
  ["showWaidcupLink", "Knopf «Waidcup» auf der Startseite"],
  ["showCmLink", "Knopf «Clubmeisterschaft» auf der Startseite"],
];

export function SettingsAdmin({ editable }: Readonly<{ editable: boolean }>): JSX.Element {
  const { data, loading, error, reload } = useAsync(adminApi.settings);
  const { status, busy, run } = useMutation(reload);
  const [draft, setDraft] = useState<SiteSettings>({ showTraining: false, showMatches: false, showWaidcupLink: false, showCmLink: false });

  useEffect(() => {
    if (data) setDraft(data);
  }, [data]);

  const save = (): void => {
    void run(() => adminApi.saveSettings(draft), "Anzeige gespeichert.");
  };

  if (loading && !data) {
    return <p>Lädt…</p>;
  }
  if (error) {
    return <LoadError text={error} onRetry={reload} />;
  }

  return (
    <section>
      <h2>Anzeige der öffentlichen Seite</h2>
      <p>Bestimmt, welche Tabs und App-Knöpfe für Besucher sichtbar sind. Ausgeblendete Bereiche bleiben in der Datenpflege erhalten.</p>
      {FLAGS.map(([flag, label]) => (
        <label key={flag} className="settings-row">
          <input
            type="checkbox"
            checked={draft[flag]}
            // Locked while saving and reloading: the reload replaces the draft.
            disabled={!editable || busy || loading}
            onChange={(event) => setDraft((current) => ({ ...current, [flag]: event.target.checked }))}
          />{" "}
          {label}
        </label>
      ))}
      {editable && (
        <div className="toolbar toolbar--top-gap">
          <button type="button" className="btn btn--primary" disabled={busy || loading} onClick={save}>
            Speichern
          </button>
        </div>
      )}
      <StatusMessage status={status} />
    </section>
  );
}
