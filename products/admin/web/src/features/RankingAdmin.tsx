/**
 * Alle TCW-Spieler mit ihrer Klassierung und der neuesten Änderung, die man
 * bearbeiten/löschen kann. Neue Änderungen entstehen nur über das
 * Klassierungsupdate (Aktionen), nicht manuell.
 */
import { useEffect, useState, type JSX } from "react";
import { safeExternalUrl, type AdminRankingChange, type AdminRankingPlayer } from "@tcw/shared";
import { adminApi } from "../api/adminClient.js";
import { useAsync } from "../useAsync.js";
import { useMutation } from "../useMutation.js";
import { LoadError, StatusMessage } from "../components/Status.js";
import { TableScroll } from "../components/TableScroll.js";

export function RankingAdmin({ editable }: Readonly<{ editable: boolean }>): JSX.Element {
  const { data, loading, error, reload } = useAsync(adminApi.rankingChanges);
  const { status, busy, run } = useMutation(reload);
  const [drafts, setDrafts] = useState<AdminRankingPlayer[]>([]);

  useEffect(() => {
    if (data) setDrafts(data);
  }, [data]);

  const update = (id: number, field: "oldKlassierung" | "newKlassierung", value: string): void => {
    setDrafts((current) => current.map((p) => (p.change?.id === id ? { ...p, change: { ...p.change, [field]: value } } : p)));
  };

  const save = (row: AdminRankingChange): void => {
    void run(
      () =>
        adminApi.updateRankingChange(row.id, {
          player_name: row.playerName,
          myTennisID: row.myTennisID,
          old_klassierung: row.oldKlassierung,
          new_klassierung: row.newKlassierung,
          changed_at: row.changedAt,
        }),
      "Änderung gespeichert.",
    );
  };

  const remove = (row: AdminRankingChange): void => {
    if (window.confirm("Klassierungsänderung wirklich löschen?")) {
      void run(() => adminApi.deleteRankingChange(row.id), "Änderung gelöscht.");
    }
  };

  if (loading && !data) return <p className="muted">Lädt…</p>;
  if (error) return <LoadError text={error} onRetry={reload} />;

  return (
    <div>
      <h2>Klassierungsänderungen</h2>
      <p className="muted">Alle TCW-Spieler; auf der Spielbetriebsseite erscheinen nur die mit Änderung.</p>
      <StatusMessage status={status} />
      <TableScroll label="Klassierungsänderungen">
        <table className="grid">
          <thead>
            <tr>
              <th>Spieler</th>
              <th>Klassierung</th>
              <th>Klassierung neu</th>
              <th>Klassierung alt</th>
              <th>Datum</th>
              {editable && <th>Aktion</th>}
            </tr>
          </thead>
          <tbody>
            {drafts.map((player) => {
              const url = safeExternalUrl(player.profileUrl);
              const row = player.change;
              return (
                <tr key={player.registryId}>
                  <td>{url ? <a href={url} target="_blank" rel="noopener noreferrer">{player.playerName}</a> : player.playerName}</td>
                  <td>{player.klassierung ?? "–"}</td>
                  {row ? (
                    <>
                      <td><input aria-label={`${player.playerName}: Klassierung neu`} value={row.newKlassierung} disabled={!editable} onChange={(e) => update(row.id, "newKlassierung", e.target.value)} /></td>
                      <td><input aria-label={`${player.playerName}: Klassierung alt`} value={row.oldKlassierung} disabled={!editable} onChange={(e) => update(row.id, "oldKlassierung", e.target.value)} /></td>
                      <td className="muted">{row.changedAt}</td>
                      {editable && (
                        <td className="actions-cell">
                          <button type="button" className="btn btn--primary" disabled={busy} onClick={() => save(row)}>Speichern</button>
                          <button type="button" className="btn btn--danger" disabled={busy} onClick={() => remove(row)}>Löschen</button>
                        </td>
                      )}
                    </>
                  ) : (
                    <td colSpan={editable ? 4 : 3} className="muted">keine Änderung</td>
                  )}
                </tr>
              );
            })}
            {drafts.length === 0 ? (
              <tr><td colSpan={editable ? 6 : 5} className="muted">Keine TCW-Spieler im Spielerregister.</td></tr>
            ) : null}
          </tbody>
        </table>
      </TableScroll>
    </div>
  );
}
