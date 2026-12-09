/**
 * Anzeige-Einstellungen: steuert die Sichtbarkeit einzelner Tabs der
 * öffentlichen Seite (Trainingsplan, Spieltermine).
 */
import { useEffect, useState, type JSX } from "react";
import type { SiteSettings } from "@tcw/shared";
import { adminApi } from "../api/adminClient.js";
import { useAsync } from "../useAsync.js";
import { useMutation } from "../useMutation.js";
import { LoadError, StatusMessage } from "../components/Status.js";

export function SettingsAdmin({ editable }: Readonly<{ editable: boolean }>): JSX.Element {
  const { data, loading, error, reload } = useAsync(adminApi.settings);
  const { status, busy, run } = useMutation(reload);
  const [draft, setDraft] = useState<SiteSettings>({ showTraining: false, showMatches: false });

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
      <p>Bestimmt, welche Tabs für Besucher sichtbar sind. Ausgeblendete Bereiche bleiben in der Datenpflege erhalten.</p>
      <label className="settings-row">
        <input
          type="checkbox"
          checked={draft.showTraining}
          disabled={!editable}
          onChange={(event) => setDraft((current) => ({ ...current, showTraining: event.target.checked }))}
        />{" "}
        Trainingsplan anzeigen
      </label>
      <label className="settings-row">
        <input
          type="checkbox"
          checked={draft.showMatches}
          disabled={!editable}
          onChange={(event) => setDraft((current) => ({ ...current, showMatches: event.target.checked }))}
        />{" "}
        Spieltermine anzeigen
      </label>
      {editable && (
        <div className="toolbar toolbar--top-gap">
          <button type="button" className="btn btn--primary" disabled={busy} onClick={save}>
            Speichern
          </button>
        </div>
      )}
      <StatusMessage status={status} />
    </section>
  );
}
