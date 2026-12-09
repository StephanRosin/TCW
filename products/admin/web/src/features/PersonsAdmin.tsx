/**
 * Personen: alle Vereinsmitglieder mit E-Mail-Adressen, Zusammenführen von Doppelten und der
 * Kontakt-Import aus Fairgate (Vorschau, dann Übernehmen). Unklare Zeilen werden nur übernommen,
 * wenn sie ausgewählt sind; der Import löscht und ändert nie bestehende Namen.
 */
import { useRef, useState, type JSX } from "react";
import { personsApi, readAsBase64, type ImportRow, type Person } from "../api/personsClient.js";
import { useAsync } from "../useAsync.js";
import { useMutation } from "../useMutation.js";
import { LoadError, StatusMessage } from "../components/Status.js";
import { TableScroll } from "../components/TableScroll.js";
import { Combobox } from "../components/Combobox.js";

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
      <TableScroll label={title}>
        <table className="grid">
          <thead><tr><th>Zeile</th><th>Name</th><th>E-Mail</th><th>Person</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.row}><td>{r.row}</td><td>{r.name}</td><td>{r.email ?? "–"}</td><td>{r.persons.map((p) => p.name).join(", ")}</td></tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </details>
  );
}

type Choice = "skip" | "create" | "link";

/** The merge target search starts at two letters and offers at most this many persons. */
const MIN_QUERY = 2;
const MAX_TARGETS = 20;

function FairgateImport({ onDone }: Readonly<{ onDone: () => void }>): JSX.Element {
  const [file, setFile] = useState<string | null>(null);
  const [plan, setPlan] = useState<ImportRow[] | null>(null);
  const [choices, setChoices] = useState<Record<number, Choice>>({});
  const [result, setResult] = useState<string | null>(null);
  // A new key empties the file input, so the same file can be chosen again.
  const [inputKey, setInputKey] = useState(0);
  const { status, busy, run } = useMutation();

  const choose = (selected: File | undefined): void => {
    setPlan(null);
    setChoices({});
    setResult(null);
    if (!selected) return;
    void run(async () => {
      try {
        const content = await readAsBase64(selected);
        setPlan(await personsApi.preview(content));
        setFile(content);
      } catch (error) {
        // Feld leeren, sonst löst dieselbe (korrigierte) Datei kein onChange mehr aus.
        setInputKey((k) => k + 1);
        throw error;
      }
    }, "Vorschau erstellt. Noch nichts übernommen.");
  };

  const chosen = (c: Choice): number[] => Object.entries(choices).filter(([, v]) => v === c).map(([row]) => Number(row));

  const apply = (): void => {
    if (!file) return;
    void run(async () => {
      const done = await personsApi.apply(file, chosen("create"), chosen("link"));
      setResult(`${done.linked} E-Mail-Adressen zugeordnet, ${done.created} neue Personen angelegt.`);
      setPlan(null);
      setFile(null);
      setInputKey((k) => k + 1);
      onDone();
    }, "Import übernommen.");
  };

  const of = (action: ImportRow["action"]): ImportRow[] => (plan ?? []).filter((r) => r.action === action);
  const pending = of("link").length + of("create").length + chosen("create").length + chosen("link").length;

  return (
    <section>
      <h2>Import aus Fairgate</h2>
      <p className="hint">Kontakt-Export aus Fairgate (.xlsx). Übernommen werden nur Name und E-Mail; Adresse und Telefon werden ignoriert, die Datei wird nicht gespeichert.</p>
      <div className="toolbar">
        <input key={inputKey} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy}
          aria-label="Fairgate-Export wählen" onChange={(e) => choose(e.target.files?.[0])} />
      </div>
      {result && <p>{result}</p>}
      {plan && (
        <>
          <p>
            {(["link", "create", "decide", "known"] as const).map((a) => `${ACTION_LABEL[a]}: ${of(a).length}`).join(" · ")}
          </p>
          <ImportRows rows={of("link")} title="E-Mail wird bestehender Person zugeordnet" />
          <ImportRows rows={of("create")} title="Neue Personen" />
          <ImportRows rows={of("known")} title="Schon bekannt (nichts zu tun)" />
          {of("decide").length > 0 && (
            <>
              <h3>Unklar – ohne Auswahl wird nichts übernommen</h3>
              <TableScroll label="Unklare Zeilen">
                <table className="grid">
                  <thead><tr><th>Zeile</th><th>Name</th><th>E-Mail</th><th>Grund</th><th>Übernehmen als</th></tr></thead>
                  <tbody>
                    {of("decide").map((r) => (
                      <tr key={r.row}>
                        <td>{r.row}</td><td>{r.name}</td><td>{r.email ?? "–"}</td><td>{r.reason}</td>
                        <td>
                          <select aria-label={`${r.name}: übernehmen als`} value={choices[r.row] ?? "skip"}
                            onChange={(e) => setChoices({ ...choices, [r.row]: e.target.value as Choice })}>
                            <option value="skip">nicht übernehmen</option>
                            <option value="create">neue Person</option>
                            {r.email && r.persons.length === 1 && <option value="link">E-Mail zu {r.persons[0]!.name}</option>}
                          </select>
                          {r.persons.length > 1 && <div className="muted">gleichnamig: {r.persons.map((p) => p.name).join(", ")}</div>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            </>
          )}
          <div className="toolbar toolbar--top-gap">
            <button type="button" className="btn btn--primary" disabled={busy || pending === 0} onClick={apply}>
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
  const [into, setInto] = useState<Person | null>(null);
  const [intoQuery, setIntoQuery] = useState("");
  const [intoOpen, setIntoOpen] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const intoField = useRef<HTMLInputElement>(null);

  // Only the first load replaces the page: a reload after the import must keep its message.
  if (loading && !data) return <p className="muted">Lädt…</p>;
  if (error) return <LoadError text={error} onRetry={reload} />;

  const persons = data ?? [];
  const needle = filter.trim().toLowerCase();
  const matches = (p: Person, text: string): boolean => p.name.toLowerCase().includes(text) || p.emails.some((e) => e.includes(text));
  const shown = needle === "" ? persons : persons.filter((p) => matches(p, needle));
  const intoNeedle = intoQuery.trim().toLowerCase();
  // Anonymised persons are no target (the server refuses them too).
  const targets = intoNeedle.length < MIN_QUERY ? [] : persons.filter((o) => o.id !== from?.id && o.active && matches(o, intoNeedle)).slice(0, MAX_TARGETS);
  const personText = (o: Person): string => `${o.name}${o.teams > 0 ? " (Team)" : ""}${o.emails[0] ? ` – ${o.emails[0]}` : ""}`;
  const startMerge = (p: Person): void => {
    setFrom(p);
    setInto(null);
    setIntoQuery("");
    setTimeout(() => intoField.current?.focus());
  };
  const stopMerge = (): void => { setFrom(null); search.current?.focus(); };

  const exportData = (p: Person): void => {
    if (busy) return;
    void run(async () => {
      const data = await personsApi.data(p.id);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      link.download = `auskunft-person-${p.id}.json`;
      link.click();
      // Firefox may still read the URL right after click().
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }, `Auskunft für ${p.name} heruntergeladen.`);
  };

  const anonymise = (p: Person): void => {
    if (busy) return;
    if (!window.confirm(`${p.name} anonymisieren? Name, E-Mail-Adressen, Notizen und Geräte werden gelöscht, offene Einsätze abgesagt. `
      + "Geleistete Helferpunkte bleiben anonym erhalten. Das lässt sich nicht rückgängig machen.")) return;
    let cancelled = 0;
    void run(async () => {
      cancelled = (await personsApi.anonymise(p.id)).cancelled;
      // The row's buttons are gone after the reload: keep the keyboard in the list.
      search.current?.focus();
    }, () => {
      if (cancelled === 0) return "Anonymisiert.";
      return cancelled === 1 ? "Anonymisiert, 1 offener Einsatz abgesagt." : `Anonymisiert, ${cancelled} offene Einsätze abgesagt.`;
    });
  };

  const merge = (): void => {
    if (!from || !into) return;
    if (!window.confirm(`${from.name} in ${personText(into)} übergehen lassen? Das lässt sich nicht rückgängig machen.`)) return;
    void run(async () => {
      await personsApi.merge(from.id, into.id);
      setFrom(null);
      setInto(null);
      search.current?.focus();
    }, "Zusammengeführt.");
  };

  return (
    <div>
      {editable && <FairgateImport onDone={reload} />}
      <h2>Personen ({persons.length})</h2>
      <div className="toolbar">
        <input ref={search} type="search" placeholder="Name oder E-Mail suchen" aria-label="Personen suchen" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      {/* Outside the table: its scroll box would cut off the suggestion list. */}
      {from && (
        <div className="combo merge-panel">
          <label htmlFor="merge-into-person">{from.name} übergeht in</label>
          <Combobox id="merge-into" inputRef={intoField} placeholder="Name oder E-Mail eingeben" describedBy="merge-into-hint"
            value={intoQuery} onType={(text) => { setIntoQuery(text); setInto(null); }}
            options={targets} optionKey={(o) => o.id} renderOption={personText}
            onChoose={(o) => { setInto(o); setIntoQuery(personText(o)); }}
            shown={intoOpen && into === null && intoNeedle.length >= MIN_QUERY} setOpen={setIntoOpen} listLabel="Zielperson"
            empty="Niemand gefunden." />
          <span id="merge-into-hint" className="hint">Die Person, die bleibt. Anonymisierte Personen stehen nicht zur Wahl.</span>
          <div className="toolbar">
            <button type="button" className="btn btn--primary" disabled={busy || into === null} onClick={merge}>Zusammenführen</button>
            <button type="button" className="btn" onClick={stopMerge}>Abbrechen</button>
          </div>
        </div>
      )}
      <StatusMessage status={status} />
      <TableScroll label="Personen">
        <table className="grid">
          <thead><tr><th>Name</th><th>E-Mail</th><th>Teams (Saison)</th>{editable && <th><span className="sr-only">Aktionen</span></th>}</tr></thead>
          <tbody>
            {shown.map((p) => (
              <tr key={p.id} aria-current={from?.id === p.id ? "true" : undefined}>
                <td>{p.name}</td>
                <td>{p.emails.join(", ") || "–"}</td>
                <td>{p.teams}</td>
                {editable && (
                  <td className="actions-cell">
                    {p.mergeable && from?.id !== p.id && (
                      <button type="button" className="btn" disabled={busy} onClick={() => startMerge(p)}>
                        Zusammenführen…
                      </button>
                    )}
                    {from?.id !== p.id && (
                      <button type="button" className="btn" aria-disabled={busy} aria-label={`Auskunft für ${p.name}`} onClick={() => exportData(p)}>Auskunft</button>
                    )}
                    {p.anonymisable && from?.id !== p.id && (
                      <button type="button" className="btn btn--danger" aria-disabled={busy} aria-label={`${p.name} anonymisieren`} onClick={() => anonymise(p)}>Anonymisieren…</button>
                    )}
                    {from?.id === p.id && <span className="muted">wird zusammengeführt (oben)</span>}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </div>
  );
}
