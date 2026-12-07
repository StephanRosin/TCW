/**
 * Helfer: Anmeldungen eines Anlasses. Filtern nach Tag und Status, mehrere auswählen und gemeinsam
 * bestätigen (erledigt, nicht gebraucht, nicht erschienen), abmelden oder eintragen (Reserve nachrücken,
 * Abmeldung rückgängig, Ergebnis korrigieren). Jede Zeile wird einzeln geprüft; was nicht ging, steht mit
 * Grund in der Meldung. Ist eine Schicht voll, bietet die Meldung „Trotzdem eintragen“ an.
 */
import { useEffect, useRef, useState, type JSX } from "react";
import { helferApi, type EventRegistration, type StatusResult } from "../api/helferClient.js";
import { useAsync } from "../useAsync.js";

const STATUS_TEXT: Record<string, string> = {
  registered: "eingetragen", waitlisted: "Reserve", cancelled: "abgemeldet", completed: "erledigt", not_needed: "nicht gebraucht", no_show: "nicht erschienen",
};
const ACTIONS: { to: string; label: string; mail?: string }[] = [
  { to: "completed", label: "Erledigt" },
  { to: "not_needed", label: "Nicht gebraucht" },
  { to: "no_show", label: "Nicht erschienen" },
  { to: "registered", label: "Eintragen", mail: "Wer von der Reserve nachrückt, bekommt eine Mail." },
  { to: "cancelled", label: "Abmelden", mail: "Wer abgemeldet wird, bekommt eine Mail." },
];
const shortDay = (iso: string): string => new Date(`${iso}T12:00:00Z`).toLocaleDateString("de-CH", { weekday: "short", day: "numeric", month: "numeric", timeZone: "UTC" });

interface Outcome { text: string; isError: boolean; full: number[] }

function summarise(results: StatusResult[], rows: EventRegistration[], label: string): Outcome {
  const nameOf = (id: number): string => rows.find((r) => r.id === id)?.name ?? `#${id}`;
  const ok = results.filter((r) => r.ok).length;
  const failed = results.filter((r): r is Extract<StatusResult, { ok: false }> => !r.ok);
  const parts = [ok > 0 ? `${label}: ${ok} geändert.` : ""];
  if (failed.length > 0) parts.push(`Nicht möglich: ${failed.map((f) => `${nameOf(f.id)} (${f.error})`).join("; ")}`);
  return { text: parts.filter(Boolean).join(" "), isError: failed.length > 0, full: failed.filter((f) => f.full).map((f) => f.id) };
}

export function HelferRegistrations({ eventId, stamp, editable, onChanged }: Readonly<{
  eventId: number; editable: boolean; onChanged: () => void;
  /** Changes when the event's counts change elsewhere (e.g. a raised max promoted someone): reload then. */
  stamp: string;
}>): JSX.Element {
  const regs = useAsync(() => helferApi.registrations(eventId));
  const bar = useRef<HTMLDivElement>(null);
  const { reload } = regs;
  const seen = useRef(stamp);
  useEffect(() => {
    if (seen.current === stamp) return;
    seen.current = stamp;
    reload();
  }, [stamp, reload]);
  const [day, setDay] = useState("");
  const [status, setStatus] = useState("");
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const rows = regs.data ?? [];
  const days = [...new Map(rows.map((r) => [r.dayId, r.day])).entries()];
  const shown = rows.filter((r) => (day === "" || String(r.dayId) === day) && (status === "" || r.status === status));
  // Only what is on screen is acted on, in the order shown (with one free place the first shown gets it).
  const chosen = shown.filter((r) => picked.has(r.id)).map((r) => r.id);
  const allPicked = shown.length > 0 && chosen.length === shown.length;
  const toggle = (id: number): void => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAll = (): void => setPicked(allPicked ? new Set() : new Set(shown.map((r) => r.id)));

  const apply = (to: string, label: string, ids: number[], overCapacity = false): void => {
    if (busy || ids.length === 0) return;
    const mail = ACTIONS.find((a) => a.to === to)?.mail;
    if (mail && !overCapacity && !window.confirm(`${label}: ${ids.length} ${ids.length === 1 ? "Anmeldung" : "Anmeldungen"}. ${mail}`)) return;
    setBusy(true);
    void helferApi.setStatus(ids, to, overCapacity)
      .then((results) => {
        const o = summarise(results, rows, label);
        setOutcome(o);
        setPicked(new Set(results.filter((r) => !r.ok).map((r) => r.id)));
        regs.reload();
        onChanged();
      })
      .catch((e: unknown) => setOutcome({ text: e instanceof Error ? e.message : String(e), isError: true, full: [] }))
      .finally(() => {
        setBusy(false);
        // The clicked button may be gone ("Trotzdem eintragen" lives in the message it replaces).
        if (document.activeElement === document.body) bar.current?.querySelector<HTMLButtonElement>("button")?.focus();
      });
  };

  return (
    <section aria-labelledby="helfer-regs-title">
      <h4 id="helfer-regs-title">Anmeldungen ({rows.length})</h4>
      <div className="toolbar">
        <label><span>Tag</span>
          <select value={day} onChange={(e) => setDay(e.target.value)}>
            <option value="">alle Tage</option>
            {days.map(([id, d]) => <option key={id} value={id}>{shortDay(d)}</option>)}
          </select>
        </label>
        <label><span>Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">alle</option>
            {Object.entries(STATUS_TEXT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
      </div>
      {editable && (
        <div className="toolbar" role="group" aria-label={`Aktion für ${chosen.length} ausgewählte`} ref={bar}>
          <span className="hint">{chosen.length} ausgewählt</span>
          {ACTIONS.map((a) => (
            <button key={a.to} type="button" className="tcw-btn" aria-disabled={chosen.length === 0}
              onClick={() => apply(a.to, a.label, chosen)}>{a.label}</button>
          ))}
        </div>
      )}
      {outcome && !outcome.isError && <output className="msg msg--ok">{outcome.text}</output>}
      {outcome?.isError && (
        <div className="msg msg--err" role="alert">
          {outcome.text}{" "}
          {outcome.full.length > 0 && (
            <button type="button" className="tcw-btn" onClick={() => apply("registered", "Trotzdem eingetragen", outcome.full, true)}>
              Trotzdem eintragen ({outcome.full.length})
            </button>
          )}
        </div>
      )}
      {regs.error && <div className="msg msg--err" role="alert">{regs.error}</div>}
      <div className="table-scroll">
        <table className="grid">
          <thead>
            <tr>
              {editable && <th><input type="checkbox" aria-label="Alle angezeigten auswählen" checked={allPicked} onChange={toggleAll} /></th>}
              <th>Name</th><th>Tag</th><th>Schicht</th><th>Status</th><th>Notiz</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                {editable && <td><input type="checkbox" aria-label={`${r.name} auswählen`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} /></td>}
                <td>{r.name}{r.team && <span className="hint"> · {r.team}</span>}{!r.verified && <span className="badge" title="Von einem nicht bestätigten Gerät angemeldet">unbestätigt</span>}</td>
                <td>{shortDay(r.day)}</td>
                <td>{[r.shift ?? r.availability ?? "nicht eingeteilt", r.task].filter(Boolean).join(" · ")}</td>
                <td>{STATUS_TEXT[r.status] ?? r.status}{r.waitlistPosition !== null && ` (${r.waitlistPosition}.)`}</td>
                <td>{r.note}</td>
              </tr>
            ))}
            {shown.length === 0 && !regs.loading && <tr><td colSpan={editable ? 6 : 5} className="hint">Keine Anmeldungen.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
