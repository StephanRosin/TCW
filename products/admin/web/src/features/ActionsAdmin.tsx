/**
 * Aktionen/Importe: Klassierungen aktualisieren (MyTennis) und Spieltermine
 * importieren (ClubResult). Die Klassierungs-Aktualisierung läuft als
 * Hintergrund-Job (~48 Min über alle Kandidaten) und wird per Polling
 * verfolgt statt die Anfrage zu blockieren.
 */
import { useEffect, useState, type JSX } from "react";
import { toErrorMessage } from "@tcw/shared";
import { adminApi } from "../api/adminClient.js";
import type { KlassierungStatus } from "../api/adminClient.js";
import { StatusMessage, useStatus } from "../components/Status.js";

const POLL_INTERVAL_MS = 3000;

export function ActionsAdmin({ editable }: Readonly<{ editable: boolean }>): JSX.Element {
  const { status, showOk, showError } = useStatus();
  const [busy, setBusy] = useState<"" | "ranking" | "matches">("");
  const [klJob, setKlJob] = useState<KlassierungStatus | null>(null);
  const [polling, setPolling] = useState(false);

  useEffect(() => {
    if (!polling) {
      return;
    }
    const id = setInterval(() => {
      adminApi
        .klassierungStatus()
        .then((current) => {
          setKlJob(current);
          if (!current.running) {
            setPolling(false);
            setBusy("");
            if (current.error) {
              showError(current.error);
            } else {
              showOk(
                `Klassierungen aktualisiert. Aktualisiert: ${current.updated}, Unverändert: ${current.unchanged}, Übersprungen: ${current.skipped}.`,
              );
            }
          }
        })
        .catch((error: unknown) => {
          showError(toErrorMessage(error));
          setPolling(false);
          setBusy("");
        });
    }, POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [polling, showOk, showError]);

  const updateRanking = async (): Promise<void> => {
    // Vor dem Warten sperren: ein Doppelklick würde sonst zwei Starts schicken.
    setBusy("ranking");
    try {
      const result = await adminApi.startKlassierungUpdate();
      if (result.alreadyRunning) {
        showError("Eine Aktualisierung läuft bereits.");
      }
      setPolling(true);
    } catch (error) {
      setBusy("");
      showError(toErrorMessage(error));
    }
  };

  const importMatches = async (): Promise<void> => {
    setBusy("matches");
    try {
      const result = await adminApi.importMatches();
      showOk(result.message ?? `Spieltermine importiert: ${result.count} Einträge.`);
    } catch (error) {
      showError(toErrorMessage(error));
    } finally {
      setBusy("");
    }
  };

  const progressPercent = klJob && klJob.total > 0 ? Math.round((klJob.processed / klJob.total) * 100) : 0;

  return (
    <div>
      <h2>Aktionen / Importe</h2>
      <p className="hint">Die Aktionen rufen Swisstennis bzw. MyTennis serverseitig auf und können einen Moment dauern.</p>
      {!editable && <p className="hint">Die Aktionen brauchen Schreibrechte für den Spielbetrieb.</p>}
      {editable && <div className="toolbar">
        <button type="button" className="btn btn--primary" disabled={busy !== ""} onClick={updateRanking}>
          {busy === "ranking" ? "Aktualisiere…" : "Klassierungen aktualisieren"}
        </button>
        <button type="button" className="btn btn--primary" disabled={busy !== ""} onClick={importMatches}>
          {busy === "matches" ? "Importiere…" : "Spieltermine importieren"}
        </button>
      </div>}
      {busy === "ranking" && klJob?.running ? (
        <div>
          <div
            className="progress"
            role="progressbar"
            aria-valuenow={klJob.processed}
            aria-valuemin={0}
            aria-valuemax={klJob.total}
          >
            <div className="progress__bar" style={{ transform: `scaleX(${progressPercent / 100})` }} />
          </div>
          <p className="hint">
            {klJob.processed}/{klJob.total} ({progressPercent}%)
          </p>
        </div>
      ) : null}
      <StatusMessage status={status} />
    </div>
  );
}
