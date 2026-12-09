/**
 * Benutzerverwaltung (Modul "users"): Konten anlegen, Rechte je Modul, sperren, neu einladen,
 * Sitzungen beenden, Protokoll. Einladungslinks werden genau einmal angezeigt und nie gespeichert.
 */
import { useState, type JSX } from "react";
import { authApi, canWrite, type AdminUser, type AuditRow, type Level, type Module, type Permissions } from "../api/authClient.js";
import { useAsync } from "../useAsync.js";
import { useMutation } from "../useMutation.js";
import { LoadError, StatusMessage } from "../components/Status.js";
import { TableScroll } from "../components/TableScroll.js";

/** Only the modules the central admin has today; others a user holds are kept as they are. */
const MODULES: Array<[Module, string]> = [["ic_teams", "Spielbetrieb"], ["persons", "Personen"], ["helfer", "Helfer"], ["users", "Benutzer"]];

function PermissionSelect({ label, value, onChange }: Readonly<{ label: string; value: Level | undefined; onChange: (l: Level | undefined) => void }>): JSX.Element {
  return (
    <select aria-label={label} value={value ?? ""} onChange={(e) => onChange((e.target.value || undefined) as Level | undefined)}>
      <option value="">kein Zugriff</option>
      <option value="read">lesen</option>
      <option value="write">bearbeiten</option>
    </select>
  );
}

function AuditTable({ label, rows }: Readonly<{ label: string; rows: AuditRow[] }>): JSX.Element {
  return (
    <TableScroll label={label}>
      <table className="grid">
        <thead><tr><th>Zeit</th><th>Wer</th><th>Was</th><th>Betrifft</th><th>IP</th></tr></thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              <td>{new Date(a.at).toLocaleString("de-CH")}</td><td>{a.actor}</td><td>{a.action}{a.detail ? ` (${a.detail})` : ""}</td><td>{a.target ?? ""}</td><td>{a.ip ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

function stateOf(u: AdminUser): string {
  if (u.disabled) return "gesperrt";
  return u.passkeys === 0 ? "Einladung offen" : `${u.passkeys} Passkey(s)`;
}

function withLevel(p: Permissions, m: Module, l: Level | undefined): Permissions {
  const next = { ...p };
  if (l) next[m] = l;
  else delete next[m];
  return next;
}

export function UsersAdmin({ permissions, myId }: Readonly<{ permissions: Permissions; myId: number }>): JSX.Element {
  const users = useAsync(authApi.users);
  const audit = useAsync(authApi.audit);
  const reloadAll = (): void => { users.reload(); audit.reload(); };
  const { status, busy, run } = useMutation(reloadAll);
  const [link, setLink] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ email: string; displayName: string; permissions: Permissions }>({ email: "", displayName: "", permissions: {} });
  const [edits, setEdits] = useState<Record<number, Permissions>>({});
  const editable = canWrite(permissions, "users");

  const invite = (action: () => Promise<{ inviteLink: string }>, message: string): void => {
    void run(async () => setLink((await action()).inviteLink), message);
  };

  if (users.loading && !users.data) return <p>Lädt…</p>;
  if (users.error) return <LoadError text={users.error} onRetry={users.reload} />;

  const row = (u: AdminUser): JSX.Element => {
    const current = edits[u.id] ?? u.permissions;
    return (
      <tr key={u.id}>
        <td>{u.displayName}<br /><span className="muted">{u.email}</span></td>
        <td>{stateOf(u)}</td>
        {MODULES.map(([m, label]) => (
          <td key={m}>
            {editable ? <PermissionSelect label={`${u.displayName}: ${label}`} value={current[m]} onChange={(l) => setEdits({ ...edits, [u.id]: withLevel(current, m, l) })} /> : current[m] ?? "–"}
          </td>
        ))}
        {editable && (
          <td className="actions-cell">
            {edits[u.id] && (
              <button type="button" className="btn btn--primary" disabled={busy}
                onClick={() => void run(async () => { await authApi.setPermissions(u.id, current); setEdits(({ [u.id]: _, ...rest }) => rest); }, "Rechte gespeichert.")}>
                Speichern
              </button>
            )}
            {/* Not on the own row: locking or re-inviting oneself ends one's own access (the server refuses it too). */}
            {u.id !== myId && (
              <button type="button" className="btn" disabled={busy}
                onClick={() => (u.disabled || window.confirm(`${u.displayName} sperren?`)) && void run(() => authApi.setDisabled(u.id, !u.disabled), u.disabled ? "Entsperrt." : "Gesperrt.")}>
                {u.disabled ? "Entsperren" : "Sperren"}
              </button>
            )}
            <button type="button" className="btn" disabled={busy} onClick={() => void run(() => authApi.endSessions(u.id), "Sitzungen beendet.")}>
              Sitzungen beenden
            </button>
            {u.id !== myId && (
              <button type="button" className="btn btn--danger" disabled={busy}
                onClick={() => window.confirm(`Alle Passkeys von ${u.displayName} löschen und neu einladen?`) && invite(() => authApi.reinvite(u.id), "Neue Einladung erstellt.")}>
                Neu einladen
              </button>
            )}
          </td>
        )}
      </tr>
    );
  };

  return (
    <section>
      <h2>Benutzer</h2>
      <TableScroll label="Benutzer">
        <table className="grid">
          <thead>
            <tr><th>Person</th><th>Status</th>{MODULES.map(([m, label]) => <th key={m}>{label}</th>)}{editable && <th><span className="sr-only">Aktionen</span></th>}</tr>
          </thead>
          <tbody>{(users.data ?? []).map(row)}</tbody>
        </table>
      </TableScroll>
      {link && (
        <div className="msg msg--ok">
          Einladungslink (72 Stunden gültig, nur jetzt sichtbar, persönlich weitergeben):<br />
          <code>{link}</code>
        </div>
      )}
      {editable && (
        <>
          <h2>Neues Konto</h2>
          <div className="toolbar">
            <input aria-label="E-Mail" placeholder="E-Mail" type="email" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
            <input aria-label="Name" placeholder="Name" value={draft.displayName} onChange={(e) => setDraft({ ...draft, displayName: e.target.value })} />
            {MODULES.map(([m, label]) => (
              <label key={m}>{label} <PermissionSelect label={label} value={draft.permissions[m]} onChange={(l) => setDraft({ ...draft, permissions: withLevel(draft.permissions, m, l) })} /></label>
            ))}
            <button type="button" className="btn btn--primary" disabled={busy}
              onClick={() => invite(async () => { const r = await authApi.createUser(draft); setDraft({ email: "", displayName: "", permissions: {} }); return r; }, "Konto angelegt.")}>
              Anlegen und einladen
            </button>
          </div>
        </>
      )}
      <StatusMessage status={status} />
      <h2>Protokoll</h2>
      {audit.error && <LoadError text={`Protokoll konnte nicht geladen werden: ${audit.error}`} onRetry={audit.reload} />}
      <AuditTable label="Protokoll" rows={audit.data?.items ?? []} />
      <h2>Fehlversuche und Sperren</h2>
      <AuditTable label="Fehlversuche und Sperren" rows={audit.data?.failures ?? []} />
    </section>
  );
}
