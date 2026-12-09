/**
 * Turnierkonfiguration pflegen (Name, SwissTennis-ID, aktiv, Reihenfolge).
 * Anmeldelink und Kategorien werden automatisch ermittelt. Pro Turnier kann
 * ein Refresh ausgelöst werden; Status zeigt letzten Import und Fehler.
 */
import { useEffect, useState, type JSX } from "react";
import type { AdminTournament } from "@tcw/shared";
import { adminApi } from "../api/adminClient.js";
import { useAsync } from "../useAsync.js";
import { useMutation } from "../useMutation.js";
import { LoadError, StatusMessage } from "../components/Status.js";
import { TableScroll } from "../components/TableScroll.js";

type TournamentDraft = Pick<
  AdminTournament,
  "id" | "name" | "swisstennisTournamentId" | "active" | "sortOrder" | "updatedAt" | "lastError"
>;

function emptyDraft(sortOrder: number): TournamentDraft {
  return { id: 0, name: "", swisstennisTournamentId: 0, active: true, sortOrder, updatedAt: "", lastError: "" };
}

export function TournamentsAdmin({ editable }: Readonly<{ editable: boolean }>): JSX.Element {
  const { data, loading, error, reload } = useAsync(adminApi.tournaments);
  const { status, busy, run, fail } = useMutation(reload);
  const [drafts, setDrafts] = useState<TournamentDraft[]>([]);

  useEffect(() => {
    if (data) setDrafts(data);
  }, [data]);

  const update = (index: number, patch: Partial<TournamentDraft>): void => {
    setDrafts((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const removeDraft = (index: number): void => {
    setDrafts((current) => current.filter((_, i) => i !== index));
  };

  const saveAll = (): void => {
    void run(
      () =>
        adminApi.saveTournaments(
          drafts.map((row, index) => ({
            name: row.name,
            swisstennis_tournament_id: row.swisstennisTournamentId,
            active: row.active ? 1 : 0,
            sort_order: index,
          })),
        ),
      "Turniere gespeichert. Import läuft im Hintergrund.",
    );
  };

  const refresh = (row: TournamentDraft): void => {
    if (row.swisstennisTournamentId <= 0) {
      fail("Bitte zuerst eine gültige Turnier-ID setzen und speichern.");
      return;
    }
    void run(() => adminApi.refreshTournament(row.swisstennisTournamentId), "Turnier aktualisiert.");
  };

  if (loading && !data) return <p className="muted">Lädt…</p>;
  if (error) return <LoadError text={error} onRetry={reload} />;

  return (
    <div>
      <h2>Turniere</h2>
      <p className="hint">Der Anmeldelink (mytennis.ch) und die Kategorien werden automatisch ermittelt.</p>
      <StatusMessage status={status} />
      <TableScroll label="Turniere">
        <table className="grid">
          <thead>
            <tr>
              <th>Name</th>
              <th>SwissTennis-ID</th>
              <th>Aktiv</th>
              <th>Status</th>
              {editable && <th>Aktion</th>}
            </tr>
          </thead>
          <tbody>
            {drafts.map((row, index) => (
              <tr key={`${row.id}-${index}`}>
                <td><input aria-label={`Turnier ${index + 1}: Name`} value={row.name} disabled={!editable} onChange={(e) => update(index, { name: e.target.value })} /></td>
                <td>
                  <input
                    aria-label={`${row.name || `Turnier ${index + 1}`}: SwissTennis-ID`}
                    type="number"
                    disabled={!editable}
                    value={row.swisstennisTournamentId || ""}
                    onChange={(e) => update(index, { swisstennisTournamentId: Number(e.target.value) })}
                  />
                </td>
                <td>
                  <select aria-label={`${row.name || `Turnier ${index + 1}`}: aktiv`} value={row.active ? "1" : "0"} disabled={!editable} onChange={(e) => update(index, { active: e.target.value === "1" })}>
                    <option value="1">Ja</option>
                    <option value="0">Nein</option>
                  </select>
                </td>
                <td className="muted">
                  {row.updatedAt ? `Stand: ${row.updatedAt.slice(0, 16).replace("T", " ")}` : "noch kein Import"}
                  {row.lastError ? <div className="msg--err">Fehler: {row.lastError}</div> : null}
                </td>
                {editable && (
                  <td className="actions-cell">
                    <button type="button" className="btn" disabled={busy} onClick={() => refresh(row)}>Refresh</button>
                    <button type="button" className="btn btn--danger" onClick={() => removeDraft(index)}>Entfernen</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
      {editable && (
        <div className="toolbar toolbar--top-gap">
          <button type="button" className="btn" onClick={() => setDrafts((c) => [...c, emptyDraft(c.length)])}>Turnier hinzufügen</button>
          <button type="button" className="btn btn--primary" disabled={busy} onClick={saveAll}>Alles speichern</button>
        </div>
      )}
    </div>
  );
}
