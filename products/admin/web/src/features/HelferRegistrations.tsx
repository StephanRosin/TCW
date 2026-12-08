/**
 * Helfer: Anmeldungen eines Anlasses. Filtern nach Tag und Status (Chips mit Anzahl). Pro Zeile klappt
 * „Ändern“ die erlaubten Schritte auf (und Verschieben); mehrere auswählen öffnet die Leiste für alle
 * Ausgewählten, jede Aktion nennt, für wie viele sie gilt. Jede Zeile wird einzeln geprüft; was nicht ging,
 * steht mit Grund in der Meldung. Ist eine Schicht voll, bietet die Meldung „Trotzdem eintragen“ an.
 */
import { Fragment, useEffect, useRef, useState, type JSX } from "react";
import { ApiError } from "../api/adminClient.js";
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
/** What an admin may set from each status; mirrors TRANSITIONS (admin) in core/services/helfer/transitions.ts. */
const NEXT: Record<string, string[]> = {
  registered: ["completed", "not_needed", "no_show", "cancelled"],
  waitlisted: ["registered", "cancelled"],
  cancelled: ["registered"],
  completed: ["not_needed", "no_show", "registered"],
  not_needed: ["completed", "no_show", "registered"],
  no_show: ["completed", "not_needed", "registered"],
};
/** "Eintragen" means something else per status. */
function rowLabel(from: string, to: string): string {
  if (to !== "registered") return ACTIONS.find((a) => a.to === to)?.label ?? to;
  if (from === "waitlisted") return "Nachrücken";
  return from === "cancelled" ? "Wieder eintragen" : "Zurück auf eingetragen";
}
const shortDay = (iso: string): string => new Date(`${iso}T12:00:00Z`).toLocaleDateString("de-CH", { weekday: "short", day: "numeric", month: "numeric", timeZone: "UTC" });

interface Outcome { text: string; isError: boolean; full: number[] }

function summarise(results: StatusResult[], rows: EventRegistration[], label: string): Outcome {
  const nameOf = (id: number): string => rows.find((r) => r.id === id)?.name ?? `#${id}`;
  const ok = results.filter((r) => r.ok).length;
  const failed = results.filter((r): r is Extract<StatusResult, { ok: false }> => !r.ok);
  const parts = [ok > 0 ? `${label}: ${ok} geändert.` : ""];
  const refused = failed.map((f) => `${nameOf(f.id)} (${f.error})`).join("; ");
  if (failed.length > 0) parts.push(`Nicht möglich: ${refused}`);
  return { text: parts.filter(Boolean).join(" "), isError: failed.length > 0, full: failed.filter((f) => f.full).map((f) => f.id) };
}

export interface MoveTarget { id: number; dayId: number; label: string }

export function HelferRegistrations({ eventId, stamp, editable, onChanged, moveTargets }: Readonly<{
  eventId: number; editable: boolean; onChanged: () => void;
  /** Direct mode: the event's shifts a registered helper can be moved to; empty in collect mode (planner). */
  moveTargets: MoveTarget[];
  /** Changes when the event's counts change elsewhere (e.g. a raised max promoted someone): reload then. */
  stamp: string;
}>): JSX.Element {
  const regs = useAsync(() => helferApi.registrations(eventId));
  const bar = useRef<HTMLFieldSetElement>(null);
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
  const [opened, setOpened] = useState<number | null>(null);
  const all = useRef<HTMLInputElement>(null);
  const rows = regs.data ?? [];
  const days = [...new Map(rows.map((r) => [r.dayId, r.day])).entries()];
  const shown = rows.filter((r) => (day === "" || String(r.dayId) === day) && (status === "" || r.status === status));
  // Only what is on screen is acted on, in the order shown (with one free place the first shown gets it).
  const chosen = shown.filter((r) => picked.has(r.id)).map((r) => r.id);
  const allPicked = shown.length > 0 && chosen.length === shown.length;
  const toggle = (id: number): void => setPicked((p) => {
    const n = new Set(p);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  const toggleAll = (): void => setPicked(allPicked ? new Set() : new Set(shown.map((r) => r.id)));
  /** The chosen rows an action applies to: the bar offers only what fits at least one. */
  const fitting = (to: string): number[] => shown.filter((r) => picked.has(r.id) && NEXT[r.status]?.includes(to)).map((r) => r.id);
  const COLS = editable ? 5 : 3;
  const chips: [string, string, number][] = [
    ["", "Alle", rows.filter((r) => day === "" || String(r.dayId) === day).length],
    ...Object.entries(STATUS_TEXT)
      .map(([k, v]): [string, string, number] => [k, v, rows.filter((r) => r.status === k && (day === "" || String(r.dayId) === day)).length])
      .filter(([k, , n]) => n > 0 || k === status),
  ];

  const apply = (to: string, label: string, ids: number[], overCapacity = false): void => {
    if (busy || ids.length === 0) return;
    const mail = ACTIONS.find((a) => a.to === to)?.mail;
    if (mail && !overCapacity && !window.confirm(`${label}: ${ids.length} ${ids.length === 1 ? "Anmeldung" : "Anmeldungen"}. ${mail}`)) return;
    setBusy(true);
    void helferApi.setStatus(ids, to, overCapacity)
      .then((results) => {
        const o = summarise(results, rows, label);
        setOutcome(o);
        // Done rows leave the choice; refused ones stay picked; a row action leaves the other picks alone.
        const done = new Set(results.filter((r) => r.ok).map((r) => r.id));
        setPicked((p) => new Set([...p].filter((id) => !done.has(id))));
        if (results.every((r) => r.ok)) setOpened(null);
        regs.reload();
        onChanged();
      })
      .catch((e: unknown) => setOutcome({ text: e instanceof Error ? e.message : String(e), isError: true, full: [] }))
      .finally(() => {
        setBusy(false);
        // The clicked button may be gone ("Trotzdem eintragen" lives in the message it replaces); check after React removed it.
        // The bar or the opened row may be gone too: then the select-all box keeps the place.
        setTimeout(() => {
          if (document.activeElement === document.body) (bar.current?.querySelector<HTMLButtonElement>("button") ?? all.current)?.focus();
        });
      });
  };

  /** True when moved; a refusal keeps the choice in the select. */
  const move = async (r: EventRegistration, toShiftId: number): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    const target = moveTargets.find((t) => t.id === toShiftId)?.label ?? "";
    try {
      try {
        await helferApi.move(r.id, toShiftId);
      } catch (e) {
        // Only a full shift may be overridden; a clash with another shift of the helper may not.
        if (!(e instanceof ApiError && /voll/.test(e.message) && window.confirm(`${target}: ${e.message} Trotzdem verschieben?`))) throw e;
        await helferApi.move(r.id, toShiftId, true);
      }
      setOutcome({ text: `${r.name} verschoben nach ${target}. Die Mail ist unterwegs.`, isError: false, full: [] });
      regs.reload();
      onChanged();
      return true;
    } catch (e) {
      setOutcome({ text: `${r.name}: ${e instanceof Error ? e.message : String(e)}`, isError: true, full: [] });
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="helfer-regs-title">
      <h4 id="helfer-regs-title">Anmeldungen ({rows.length})</h4>
      <p><a className="tcw-btn" href={`/api/helfer/events/${eventId}/registrations.csv`} download>Als CSV herunterladen</a></p>
      <div className="toolbar">
        <label><span>Tag</span>
          <select value={day} onChange={(e) => setDay(e.target.value)}>
            <option value="">alle Tage</option>
            {days.map(([id, d]) => <option key={id} value={id}>{shortDay(d)}</option>)}
          </select>
        </label>
      </div>
      <fieldset className="status-chips">
        <legend className="sr-only">Status</legend>
        {chips.map(([key, text, n]) => (
          <button key={key} type="button" className="chip" aria-pressed={status === key} onClick={() => setStatus(key)}>
            {text} <span className="chip__n">{n}</span>
          </button>
        ))}
      </fieldset>
      {editable && chosen.length > 0 && (
        <fieldset className="bulk-bar" ref={bar}>
          <legend>{chosen.length} ausgewählt</legend>
          {ACTIONS.map((a) => {
            const ids = fitting(a.to);
            return ids.length > 0 && (
              <button key={a.to} type="button" className="tcw-btn" onClick={() => apply(a.to, a.label, ids)}>
                {a.label}{ids.length < chosen.length && ` (${ids.length})`}
              </button>
            );
          })}
          <button type="button" className="tcw-btn bulk-bar__clear" onClick={() => setPicked(new Set())}>Auswahl aufheben</button>
        </fieldset>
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
              {editable && <th><input ref={all} type="checkbox" aria-label="Alle angezeigten auswählen" checked={allPicked} onChange={toggleAll} /></th>}
              <th>Name und Status</th><th className="wide-only">Einsatz</th><th className="wide-only">Notiz</th>
              {editable && <th><span className="sr-only">Ändern</span></th>}
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const place = `${shortDay(r.day)} · ${[r.shift ?? r.availability ?? "nicht eingeteilt", r.task].filter(Boolean).join(" · ")}`;
              const isOpen = opened === r.id;
              return (
                <Fragment key={r.id}>
                  <tr className={picked.has(r.id) ? "is-picked" : undefined}>
                    {editable && <td><input type="checkbox" aria-label={`${r.name} auswählen`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} /></td>}
                    <td>
                      <span className="reg__name">{r.name}</span>{r.team && <span className="hint"> · {r.team}</span>}
                      {!r.verified && <span className="badge" title="Von einem nicht bestätigten Gerät angemeldet">unbestätigt</span>}
                      <span className={`reg-state reg-state--${r.status}`}>{STATUS_TEXT[r.status] ?? r.status}{r.waitlistPosition !== null && ` (${r.waitlistPosition}.)`}</span>
                      <span className="narrow-only hint">{place}{r.note && ` · ${r.note}`}</span>
                    </td>
                    <td className="wide-only">{place}</td>
                    <td className="wide-only">{r.note}</td>
                    {editable && (
                      <td>
                        <button type="button" className="tcw-btn" aria-expanded={isOpen} aria-controls={`reg-actions-${r.id}`}
                          aria-label={`${r.name}: ändern`} onClick={() => setOpened(isOpen ? null : r.id)}>Ändern</button>
                      </td>
                    )}
                  </tr>
                  {editable && isOpen && (
                    <tr id={`reg-actions-${r.id}`} className="reg-actions">
                      <td colSpan={COLS}>
                        <div className="reg-actions__row" role="group" aria-label={`${r.name}: Status setzen`}>
                          {NEXT[r.status]?.map((to, i) => (
                            <button key={to} type="button" className={`tcw-btn${i === 0 ? " tcw-btn--primary" : ""}`}
                              onClick={() => apply(to, rowLabel(r.status, to), [r.id])}>{rowLabel(r.status, to)}</button>
                          ))}
                        </div>
                        {r.status === "registered" && moveTargets.length > 1 && (
                          <MoveControl name={r.name} targets={moveTargets.filter((t) => t.id !== r.shiftId)} onMove={(to) => move(r, to)} />
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {shown.length === 0 && !regs.loading && <tr><td colSpan={COLS} className="hint">Keine Anmeldungen.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Choosing a shift does nothing yet; only the button moves (a keystroke in a select must not send mails). */
function MoveControl({ name, targets, onMove }: Readonly<{ name: string; targets: MoveTarget[]; onMove: (shiftId: number) => Promise<boolean> }>) {
  const [to, setTo] = useState("");
  return (
    <span className="move-control">
      <select aria-label={`${name} verschieben nach`} value={to} onChange={(e) => setTo(e.target.value)}>
        <option value="">Verschieben nach …</option>
        {targets.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
      </select>
      <button type="button" className="tcw-btn" aria-label={`${name} verschieben`} aria-disabled={to === ""}
        onClick={() => { if (to) void onMove(Number(to)).then((done) => { if (done) setTo(""); }); }}>
        Verschieben
      </button>
    </span>
  );
}
