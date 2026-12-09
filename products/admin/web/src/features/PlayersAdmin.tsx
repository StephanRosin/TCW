/**
 * Kader der aktuellen Saison pflegen: eine Zeile ist eine Teamzuordnung einer Person. Eine Person
 * kann in mehreren Teams spielen, eines davon ist ihr Hauptteam. Neuer Spieler oder geänderter
 * Name löst serverseitig eine MyTennis-Suche aus (Klassierung/Profil-URL werden übernommen).
 */
import { useEffect, useRef, useState, type JSX } from "react";
import { CAPTAIN_STATUS, parseMyTennisId, type AdminTeam } from "@tcw/shared";
import { adminApi } from "../api/adminClient.js";
import { useAsync } from "../useAsync.js";
import { useMutation } from "../useMutation.js";
import { LoadError, StatusMessage } from "../components/Status.js";
import { TableScroll } from "../components/TableScroll.js";

interface MemberHit {
  id: number;
  displayName: string;
  klassierung: string | null;
  profileUrl: string | null;
}

const CAPTAIN_OPTIONS: Array<{ value: number; label: string }> = [
  { value: CAPTAIN_STATUS.none, label: "Kein Captain" },
  { value: CAPTAIN_STATUS.captain, label: "Captain" },
  { value: CAPTAIN_STATUS.viceCaptain, label: "Capt. Stv." },
];

interface PlayerDraft {
  id: number;
  personId: number;
  name: string;
  klassierung: string;
  mytennisId: string;
  teamId: number;
  captainStatus: number;
  isPrimary: boolean;
}

type NewPlayer = Omit<PlayerDraft, "id" | "personId">;

function emptyPlayer(teamId: number): NewPlayer {
  return { name: "", klassierung: "", mytennisId: "", teamId, captainStatus: CAPTAIN_STATUS.none, isPrimary: false };
}

/** True when the row differs from what was loaded: only then "Speichern" does something. */
function isChanged(draft: PlayerDraft, saved: PlayerDraft | undefined): boolean {
  return saved === undefined || (Object.keys(draft) as Array<keyof PlayerDraft>).some((key) => draft[key] !== saved[key]);
}

function toBody(player: NewPlayer): Record<string, unknown> {
  return {
    name: player.name,
    klassierung: player.klassierung,
    mytennisId: player.mytennisId,
    team_id: player.teamId,
    captain_status: player.captainStatus,
    is_primary: player.isPrimary,
  };
}

export function PlayersAdmin({ editable }: Readonly<{ editable: boolean }>): JSX.Element {
  const playersState = useAsync(adminApi.players);
  const teamsState = useAsync(adminApi.teams);
  const { status, busy, run } = useMutation(playersState.reload);
  const [drafts, setDrafts] = useState<PlayerDraft[]>([]);
  const [newPlayer, setNewPlayer] = useState<NewPlayer>(emptyPlayer(0));
  const [search, setSearch] = useState("");
  const [teamFilter, setTeamFilter] = useState(0);
  const [memberHits, setMemberHits] = useState<MemberHit[]>([]);
  const suggestTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suggestSeq = useRef(0);

  useEffect(() => {
    if (playersState.data) setDrafts(playersState.data);
  }, [playersState.data]);

  // Debounced Mitglieder-Suche fürs Namensfeld des "neuer Spieler"-Formulars;
  // manuelles Eintippen ohne Treffer bleibt weiterhin möglich.
  useEffect(() => () => {
    if (suggestTimer.current) clearTimeout(suggestTimer.current);
  }, []);

  const onNameInput = (value: string): void => {
    setNewPlayer((p) => ({ ...p, name: value }));
    if (suggestTimer.current) clearTimeout(suggestTimer.current);
    if (value.trim().length < 2) {
      setMemberHits([]);
      return;
    }
    suggestTimer.current = setTimeout(() => {
      // "Latest query wins": langsame ältere Antworten dürfen neuere nicht überschreiben.
      const seq = ++suggestSeq.current;
      adminApi
        .memberSuggest(value)
        .then((res) => {
          if (seq === suggestSeq.current) setMemberHits(res.items);
        })
        .catch(() => {
          // Fehlgeschlagene Live-Suche zeigt schlicht keine Vorschläge an.
          if (seq === suggestSeq.current) setMemberHits([]);
        });
    }, 250);
  };

  const pickMember = (hit: MemberHit): void => {
    setNewPlayer((p) => ({ ...p, name: hit.displayName, klassierung: hit.klassierung ?? "", mytennisId: parseMyTennisId(hit.profileUrl) ?? "" }));
    setMemberHits([]);
  };

  const teams: AdminTeam[] = teamsState.data ?? [];

  const updateDraft = (id: number, field: keyof PlayerDraft, value: string | number | boolean): void => {
    setDrafts((current) => current.map((player) => (player.id === id ? { ...player, [field]: value } : player)));
  };

  const remove = (player: PlayerDraft): void => {
    if (window.confirm(`${player.name} aus diesem Team entfernen?`)) {
      void run(() => adminApi.deletePlayer(player.id), "Spieler aus dem Team entfernt.");
    }
  };

  // Persons with more than one team in the season: only for them the Hauptteam choice matters.
  const teamCount = new Map<number, number>();
  for (const p of playersState.data ?? []) teamCount.set(p.personId, (teamCount.get(p.personId) ?? 0) + 1);

  // Nur das erste Laden ersetzt die Seite; ein Neuladen nach dem Speichern lässt sie stehen.
  if ((playersState.loading && !playersState.data) || (teamsState.loading && !teamsState.data)) return <p className="muted">Lädt…</p>;
  if (playersState.error) return <LoadError text={playersState.error} onRetry={playersState.reload} />;

  // Filter and name the rows by what was loaded, so typing in a row neither hides it nor renames its fields.
  const saved = new Map((playersState.data ?? []).map((p) => [p.id, p]));
  const needle = search.trim().toLowerCase();
  const shown = drafts.filter((draft) => {
    const p = saved.get(draft.id) ?? draft;
    return (needle === "" || p.name.toLowerCase().includes(needle)) && (teamFilter === 0 || p.teamId === teamFilter);
  });

  const teamSelect = (label: string, value: number, onChange: (teamId: number) => void): JSX.Element => (
    <select aria-label={label} value={value} disabled={!editable} onChange={(e) => onChange(Number(e.target.value))}>
      <option value={0} disabled>– Team –</option>
      {teams.map((team) => (
        <option key={team.id} value={team.id}>{team.captain ? `${team.displayName} · ${team.captain}` : team.displayName}</option>
      ))}
    </select>
  );

  return (
    <div>
      <h2>Spieler</h2>
      <p className="hint">Neuer Spieler oder geänderter Name löst automatisch eine MyTennis-Suche aus – das kann einen Moment dauern.</p>
      <p className="hint">Spielt jemand in einem zweiten Team: die Person unten mit gleichem Namen (oder gleicher mytennis-ID) beim zweiten Team hinzufügen. Das Hauptteam zählt für die Helferpunkte.</p>
      {teamsState.error && <LoadError text={`Teams konnten nicht geladen werden: ${teamsState.error}`} onRetry={teamsState.reload} />}
      <div className="toolbar">
        <input type="search" aria-label="Spieler suchen" placeholder="Name suchen" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select aria-label="Nach Team filtern" value={teamFilter} onChange={(e) => setTeamFilter(Number(e.target.value))}>
          <option value={0}>alle Teams</option>
          {teams.map((team) => <option key={team.id} value={team.id}>{team.displayName}</option>)}
        </select>
      </div>
      <StatusMessage status={status} />
      <TableScroll label="Spieler">
        <table className="grid">
          <thead>
            <tr>
              <th>Klassierung</th>
              <th>Name</th>
              <th>mytennis-ID</th>
              <th>Team</th>
              <th>Captain</th>
              <th>Hauptteam</th>
              {editable && <th>Aktion</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map((player) => {
              const original = saved.get(player.id);
              const who = original?.name ?? player.name;
              return (
                <tr key={player.id}>
                  <td><input aria-label={`${who}: Klassierung`} value={player.klassierung} disabled={!editable} onChange={(e) => updateDraft(player.id, "klassierung", e.target.value)} /></td>
                  <td><input aria-label={`${who}: Name`} value={player.name} disabled={!editable} onChange={(e) => updateDraft(player.id, "name", e.target.value)} /></td>
                  <td><input aria-label={`${who}: mytennis-ID`} value={player.mytennisId} disabled={!editable} inputMode="numeric" placeholder="z. B. 177712" onChange={(e) => updateDraft(player.id, "mytennisId", e.target.value)} /></td>
                  <td>{teamSelect(`${who}: Team`, player.teamId, (teamId) => updateDraft(player.id, "teamId", teamId))}</td>
                  <td>
                    <select aria-label={`${who}: Captain`} value={player.captainStatus} disabled={!editable} onChange={(e) => updateDraft(player.id, "captainStatus", Number(e.target.value))}>
                      {CAPTAIN_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    {(teamCount.get(player.personId) ?? 1) > 1 ? (
                      <input
                        type="checkbox"
                        aria-label={`Hauptteam von ${who}`}
                        checked={player.isPrimary}
                        // Unchecking alone has no meaning: the Hauptteam moves by checking it at the other team.
                        disabled={!editable || (original?.isPrimary ?? false)}
                        onChange={(e) => updateDraft(player.id, "isPrimary", e.target.checked)}
                      />
                    ) : null}
                  </td>
                  {editable && (
                    <td className="actions-cell">
                      <button type="button" className="btn btn--primary" disabled={busy || !isChanged(player, original)} onClick={() => run(() => adminApi.updatePlayer(player.id, toBody(player)), "Spieler gespeichert.")}>Speichern</button>
                      <button type="button" className="btn btn--danger" disabled={busy} onClick={() => remove(player)}>Löschen</button>
                    </td>
                  )}
                </tr>
              );
            })}
            {shown.length === 0 && drafts.length > 0 && <tr><td colSpan={editable ? 7 : 6} className="muted">Keine Spieler gefunden.</td></tr>}
            {editable && <tr>
              <td><input aria-label="Neuer Spieler: Klassierung" value={newPlayer.klassierung} onChange={(e) => setNewPlayer({ ...newPlayer, klassierung: e.target.value })} /></td>
              <td className="member-suggest-wrap">
                <input
                  aria-label="Neuer Spieler: Name"
                  value={newPlayer.name}
                  autoComplete="off"
                  onChange={(e) => onNameInput(e.target.value)}
                  onBlur={() => setTimeout(() => setMemberHits([]), 150)}
                />
                {memberHits.length > 0 && (
                  <ul className="member-suggest-list">
                    {memberHits.map((hit) => (
                      <li key={hit.id}>
                        <button type="button" className="member-suggest-item" onMouseDown={(e) => e.preventDefault()} onClick={() => pickMember(hit)}>
                          {hit.displayName}{hit.klassierung ? ` (${hit.klassierung})` : ""}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </td>
              <td><input aria-label="Neuer Spieler: mytennis-ID" value={newPlayer.mytennisId} inputMode="numeric" placeholder="z. B. 177712" onChange={(e) => setNewPlayer({ ...newPlayer, mytennisId: e.target.value })} /></td>
              <td>{teamSelect("Neuer Spieler: Team", newPlayer.teamId, (teamId) => setNewPlayer({ ...newPlayer, teamId }))}</td>
              <td>
                <select aria-label="Neuer Spieler: Captain" value={newPlayer.captainStatus} onChange={(e) => setNewPlayer({ ...newPlayer, captainStatus: Number(e.target.value) })}>
                  {CAPTAIN_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </td>
              <td />
              <td>
                <button type="button" className="btn btn--primary" disabled={busy} onClick={() => run(async () => {
                  await adminApi.createPlayer(toBody(newPlayer));
                  setNewPlayer(emptyPlayer(newPlayer.teamId));
                }, "Spieler angelegt.")}>Hinzufügen</button>
              </td>
            </tr>}
          </tbody>
        </table>
      </TableScroll>
    </div>
  );
}
