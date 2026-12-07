/**
 * Personen: alle Vereinsmitglieder mit E-Mail-Adressen, Zusammenführen von Doppelten und der
 * Kontakt-Import aus Fairgate (Vorschau, dann Übernehmen). Unklare Zeilen werden nur angelegt,
 * wenn sie angekreuzt sind; der Import löscht und ändert nie bestehende Namen.
 */
import { useState, type JSX } from "react";
import { personsApi, readAsBase64, type ImportRow, type Person } from "../api/personsClient.js";
import { useAsync } from "../useAsync.js";
import { useMutation } from "../useMutation.js";
import { StatusMessage } from "../components/Status.js";

const ACTION_LABEL: Record<ImportRow["action"], string> = {
  known: "schon bekannt",
  link: "E-Mail zu bestehender Person",
  create: "neue Person",
  decide: "unklar",
};

function ImportRows({ rows, title }: Readonly<{ rows: ImportRow[]; title: string }>): JSX.Element | null {
  if (rows.length === 0) return null;
  return (
    <details>
      <summary>{title} ({rows.length})</summary>
      <table className="grid">
        <thead><tr><th>Zeile</th><th>Name</th><th>E-Mail</th><th>Person</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.row}><td>{r.row}</td><td>{r.name}</td><td>{r.email ?? "–"}</td><td>{r.persons.map((p) => p.name).join(", ")}</td></tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

function FairgateImport({ onDone }: Readonly<{ onDone: () => void }>): JSX.Element {
  const [file, setFile] = useState<string | null>(null);
  const [plan, setPlan] = useState<ImportRow[] | null>(null);
  const [create, setCreate] = useState<Set<number>>(new Set());
  const { status, busy, run } = useMutation();

  const choose = (selected: File | undefined): void => {
    setPlan(null);
    setCreate(new Set());
    if (!selected) return;
    void run(async () => {
      const content = await readAsBase64(selected);
      setPlan(await personsApi.preview(content));
      setFile(content);
    }, "Vorschau erstellt. Noch nichts übernommen.");
  };

  const apply = (): void => {
    if (!file) return;
    void run(async () => {
      const result = await personsApi.apply(file, [...create]);
      setPlan(null);
      setFile(null);
      onDone();
      return result;
    }, "Import übernommen.");
  };

  const toggle = (row: number): void => {
    const next = new Set(create);
    if (next.has(row)) next.delete(row);
    else next.add(row);
    setCreate(next);
  };

  const of = (action: ImportRow["action"]): ImportRow[] => (plan ?? []).filter((r) => r.action === action);

  return (
    <section>
      <h2>Import aus Fairgate</h2>
      <p className="hint">Kontakt-Export aus Fairgate (.xlsx). Übernommen werden nur Name und E-Mail; Adresse und Telefon werden ignoriert, die Datei wird nicht gespeichert.</p>
      <div className="toolbar">
        <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy}
          onChange={(e) => choose(e.target.files?.[0])} />
      </div>
      {plan && (
        <>
          <p>
            {(["link", "create", "decide", "known"] as const).map((a) => `${ACTION_LABEL[a]}: ${of(a).length}`).join(" · ")}
          </p>
          <ImportRows rows={of("link")} title="E-Mail wird bestehender Person zugeordnet" />
          <ImportRows rows={of("create")} title="Neue Personen" />
          {of("decide").length > 0 && (
            <>
              <h3>Unklar – nur angekreuzte werden als neue Person angelegt</h3>
              <div className="table-scroll">
                <table className="grid">
                  <thead><tr><th>Anlegen</th><th>Zeile</th><th>Name</th><th>E-Mail</th><th>Grund</th><th>Gleichnamige Personen</th></tr></thead>
                  <tbody>
                    {of("decide").map((r) => (
                      <tr key={r.row}>
                        <td><input type="checkbox" aria-label={`${r.name} anlegen`} checked={create.has(r.row)} onChange={() => toggle(r.row)} /></td>
                        <td>{r.row}</td><td>{r.name}</td><td>{r.email ?? "–"}</td><td>{r.reason}</td>
                        <td>{r.persons.map((p) => p.name).join(", ")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <div className="toolbar toolbar--top-gap">
            <button type="button" className="btn btn--primary" disabled={busy || (of("link").length + of("create").length + create.size === 0)} onClick={apply}>
              Übernehmen
            </button>
          </div>
        </>
      )}
      <StatusMessage status={status} />
    </section>
  );
}

export function PersonsAdmin({ editable }: Readonly<{ editable: boolean }>): JSX.Element {
  const { data, loading, error, reload } = useAsync(personsApi.list);
  const { status, busy, run } = useMutation(reload);
  const [filter, setFilter] = useState("");
  const [from, setFrom] = useState<Person | null>(null);
  const [into, setInto] = useState("");

  // Only the first load replaces the page: a reload after the import must keep its message.
  if (loading && !data) return <p className="muted">Lädt…</p>;
  if (error) return <div className="msg msg--err">{error}</div>;

  const persons = data ?? [];
  const needle = filter.trim().toLowerCase();
  const shown = needle === "" ? persons : persons.filter((p) => p.name.toLowerCase().includes(needle) || p.emails.some((e) => e.includes(needle)));

  const merge = (): void => {
    if (!from || into === "") return;
    void run(async () => {
      await personsApi.merge(from.id, Number(into));
      setFrom(null);
      setInto("");
    }, "Zusammengeführt.");
  };

  return (
    <div>
      {editable && <FairgateImport onDone={reload} />}
      <h2>Personen ({persons.length})</h2>
      <div className="toolbar">
        <input type="search" placeholder="Name oder E-Mail suchen" aria-label="Personen suchen" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      {from && (
        <div className="toolbar">
          <span><strong>{from.name}</strong> übergeht in</span>
          <select value={into} onChange={(e) => setInto(e.target.value)} aria-label="Zielperson">
            <option value="">– Person wählen –</option>
            {persons.filter((p) => p.id !== from.id).map((p) => (
              <option key={p.id} value={p.id}>{p.name}{p.teams > 0 ? " (Team)" : ""}{p.emails[0] ? ` – ${p.emails[0]}` : ""}</option>
            ))}
          </select>
          <button type="button" className="btn btn--primary" disabled={busy || into === ""} onClick={merge}>Zusammenführen</button>
          <button type="button" className="btn" onClick={() => setFrom(null)}>Abbrechen</button>
        </div>
      )}
      <StatusMessage status={status} />
      <div className="table-scroll">
        <table className="grid">
          <thead><tr><th>Name</th><th>E-Mail</th><th>Teams (Saison)</th>{editable && <th />}</tr></thead>
          <tbody>
            {shown.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td>{p.emails.join(", ") || "–"}</td>
                <td>{p.teams}</td>
                {editable && (
                  <td className="actions-cell">
                    {p.mergeable && (
                      <button type="button" className="btn" disabled={busy} onClick={() => { setFrom(p); setInto(""); }}>
                        Zusammenführen…
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
