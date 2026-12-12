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
import { MailIcon, MailMark } from "../components/Icons.js";
import { LoadError } from "../components/Status.js";
import { TableScroll } from "../components/TableScroll.js";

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

/** `row`: the message belongs to that row's open actions; without it, to the bar under the table. */
interface Outcome { text: string; isError: boolean; full: number[]; row?: number }

function summarise(results: StatusResult[], rows: EventRegistration[], label: string): Outcome {
  const nameOf = (id: number): string => rows.find((r) => r.id === id)?.name ?? `#${id}`;
  const ok = results.filter((r) => r.ok).length;
  const failed = results.filter((r): r is Extract<StatusResult, { ok: false }> => !r.ok);
  const parts = [ok > 0 ? `${label}: ${ok} geändert.` : ""];
  const refused = failed.map((f) => `${nameOf(f.id)} (${f.error})`).join("; ");
  if (failed.length > 0) parts.push(`Nicht möglich: ${refused}`);
  return { text: parts.filter(Boolean).join(" "), isError: failed.length > 0, full: failed.filter((f) => f.full).map((f) => f.id) };
}

/** name without counts (for the success text, which must not repeat stale numbers); load "3/4, 1 Reserve" for the choice. */
export interface MoveTarget { id: number; dayId: number; name: string; load: string; waitlist: number }
/** Today as YYYY-MM-DD in the browser's zone: "Erledigt" is the first choice only once the day has come. */
const today = (): string => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

/** What a move does, said before it happens (1.4): who, from where to where, who gets a mail, who may move up. */
function moveQuestion(r: Pick<EventRegistration, "name" | "shift" | "hasEmail">, target: MoveTarget, from: MoveTarget | undefined): string {
  const mail = r.hasEmail ? `${r.name} bekommt eine Mail.` : `${r.name} hat keine Mail-Adresse und wird nicht benachrichtigt.`;
  const up = from && from.waitlist > 0 ? ` Auf der bisherigen Schicht kann die erste Person von der Reserve nachrücken (solange die Anmeldung offen ist und die Schicht mehr als 24 Stunden entfernt liegt); sie bekommt dann eine Mail.` : "";
  return `${r.name} verschieben?\n\nBisher: ${r.shift ?? "–"}\nNeu: ${target.name}\n\n${mail}${up}`;
}

export function HelferRegistrations({ eventId, stamp, editable, onChanged, moveTargets, review }: Readonly<{
  eventId: number; editable: boolean; onChanged: () => void;
  /** "Teilnahmen prüfen" in the overview: show that day's rows still to judge. A new object on each click. */
  review?: { dayId: number };
  /** Direct mode: the event's shifts a registered helper can be moved to; empty in collect mode (planner). */
  moveTargets: MoveTarget[];
  /** Changes when the event's counts change elsewhere (e.g. a raised max promoted someone): reload then. */
  stamp: string;
}>): JSX.Element {
  const regs = useAsync(() => helferApi.registrations(eventId));
  const dock = useRef<HTMLDivElement>(null);
  /** Where focus returns once the reloaded rows are drawn; the clicked button may be gone by then. */
  const refocus = useRef<{ to: number | "bar"; before: EventRegistration[] | null } | null>(null);
  useEffect(() => {
    const pending = refocus.current;
    if (pending === null || regs.loading || regs.data === pending.before) return;
    refocus.current = null;
    const row = pending.to;
    if (document.activeElement !== document.body && document.activeElement !== null) return;
    // A row action returns to that row's "Ändern", a bar action to its message, else the select-all box.
    const back = row === "bar" ? dock.current?.querySelector<HTMLElement>(".msg") : document.querySelector<HTMLElement>(`[aria-controls="reg-actions-${row}"]`);
    (back ?? dock.current?.querySelector<HTMLElement>(".msg") ?? all.current)?.focus();
  });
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
  useEffect(() => {
    if (!review) return;
    setDay(String(review.dayId));
    setStatus("registered");
    setPicked(new Set());
  }, [review]);
  const rows = regs.data ?? [];
  const days = [...new Map(rows.map((r) => [r.dayId, r.day])).entries()];
  const matches = (r: EventRegistration, d: string, s: string): boolean => (d === "" || String(r.dayId) === d) && (s === "" || r.status === s);
  const shown = rows.filter((r) => matches(r, day, status));
  /** Neuer Filter: was er verbirgt, fällt aus der Auswahl, damit es nicht später unbemerkt wieder ausgewählt auftaucht. */
  const filter = (d: string, s: string): void => {
    setDay(d);
    setStatus(s);
    setPicked((p) => new Set(rows.filter((r) => p.has(r.id) && matches(r, d, s)).map((r) => r.id)));
  };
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

  // Only a promotion from the reserve and a cancellation send mail.
  const mails = (to: string, ids: number[]): number =>
    ids.filter((id) => to === "cancelled" || (to === "registered" && rows.find((r) => r.id === id)?.status === "waitlisted")).length;
  const apply = (to: string, label: string, ids: number[], overCapacity = false, row?: number): void => {
    if (busy || ids.length === 0) return;
    // Ask only when a mail goes out.
    const mailed = mails(to, ids);
    const mail = ACTIONS.find((a) => a.to === to)?.mail;
    if (mail && mailed > 0 && !overCapacity && !window.confirm(`${label}: ${ids.length} ${ids.length === 1 ? "Anmeldung" : "Anmeldungen"}. ${mail}`)) return;
    setBusy(true);
    void helferApi.setStatus(ids, to, overCapacity)
      .then((results) => {
        setOutcome({ ...summarise(results, rows, label), row });
        // Done rows leave the choice; refused ones stay picked; a row action leaves the other picks alone.
        const done = new Set(results.filter((r) => r.ok).map((r) => r.id));
        setPicked((p) => new Set([...p].filter((id) => !done.has(id))));
        refocus.current = { to: row ?? "bar", before: regs.data };
        regs.reload();
        onChanged();
      })
      .catch((e: unknown) => setOutcome({ text: e instanceof Error ? e.message : String(e), isError: true, full: [], row }))
      .finally(() => {
        setBusy(false);
      });
  };
  const dismiss = <button type="button" className="tcw-btn msg__close" onClick={() => setOutcome(null)}>Schliessen</button>;
  const message = (o: Outcome): JSX.Element => (o.isError ? (
    <div className="msg msg--err" role="alert" tabIndex={-1}>
      {o.text}{" "}
      {o.full.length > 0 && (
        <button type="button" className="tcw-btn" onClick={() => apply("registered", "Trotzdem eingetragen", o.full, true, o.row)}>
          Trotzdem eintragen ({o.full.length})
        </button>
      )}{" "}{dismiss}
    </div>
  ) : <output className="msg msg--ok" tabIndex={-1}>{o.text} {dismiss}</output>);

  /** True when moved; a refusal keeps the choice in the select. */
  const move = async (r: EventRegistration, toShiftId: number): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    const target = moveTargets.find((t) => t.id === toShiftId);
    if (!target || !window.confirm(moveQuestion(r, target, moveTargets.find((t) => t.id === r.shiftId)))) {
      setBusy(false);
      return false;
    }
    try {
      try {
        await helferApi.move(r.id, toShiftId);
      } catch (e) {
        // Only a full shift may be overridden; a clash with another shift of the helper may not.
        if (!(e instanceof ApiError && e.full && window.confirm(`${target.name}: ${e.message} Trotzdem verschieben?`))) throw e;
        await helferApi.move(r.id, toShiftId, true);
      }
      setOutcome({ text: `${r.name} verschoben nach ${target.name}.${r.hasEmail ? " Die Mail ist unterwegs." : ""}`, isError: false, full: [], row: r.id });
      regs.reload();
      onChanged();
      return true;
    } catch (e) {
      setOutcome({ text: `${r.name}: ${e instanceof Error ? e.message : String(e)}`, isError: true, full: [], row: r.id });
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="helfer-regs-title">
      <div className="regs-head">
        <h4 id="helfer-regs-title">Anmeldungen <span className="hint">({rows.length} Einträge, inkl. Abmeldungen)</span></h4>
        <span className="regs-head__csv">
          <a className="tcw-btn" href={`/api/helfer/events/${eventId}/registrations.csv`} download>Alle Anmeldungen als CSV</a>
          <span className="hint">unabhängig vom Filter</span>
        </span>
      </div>
      {/* Day and status filter on one line: both narrow the same table. */}
      <div className="toolbar regs-filter">
        <label className="season-picker"><span>Tag</span>
          <select value={day} onChange={(e) => filter(e.target.value, status)}>
            <option value="">alle Tage</option>
            {days.map(([id, d]) => <option key={id} value={id}>{shortDay(d)}</option>)}
          </select>
        </label>
      <fieldset className="status-chips">
        <legend className="sr-only">Status</legend>
        {chips.map(([key, text, n]) => (
          <button key={key} type="button" className="chip" aria-pressed={status === key} onClick={() => filter(day, key)}>
            {text} <span className="chip__n">{n}</span>
          </button>
        ))}
      </fieldset>
      </div>
      <output className="sr-only">{editable && chosen.length > 0 ? `${chosen.length} ausgewählt; die Aktionen stehen unter der Tabelle.` : ""}</output>
      {regs.error && <LoadError text={regs.error} onRetry={regs.reload} />}
      <TableScroll label="Anmeldungen">
        <table className="grid">
          <thead>
            <tr>
              {editable && (
                <th className="pick-cell">
                  <label><input ref={all} type="checkbox" aria-label="Alle angezeigten auswählen" checked={allPicked} onChange={toggleAll} /></label>
                </th>
              )}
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
                    {editable && (
                      <td className="pick-cell">
                        <label><input type="checkbox" aria-label={`${r.name} auswählen`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} /></label>
                      </td>
                    )}
                    <td>
                      <span className="reg__name">{r.name}</span>{r.team && <span className="hint"> · {r.team}</span>}
                      {!r.verified && r.status !== "cancelled" && (
                        <span className="badge" title="Angemeldet, bevor das Gerät per Mail bestätigt war. Nur zur Information, du musst nichts freigeben.">
                          Gerät bei Anmeldung unbestätigt
                        </span>
                      )}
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
                        <fieldset className="reg-actions__row">
                          <legend className="sr-only">{r.name}: Status setzen</legend>
                          {NEXT[r.status]?.map((to, i) => (
                            <button key={to} type="button" className={`tcw-btn${i === 0 && (to !== "completed" || r.day <= today()) ? " tcw-btn--primary" : ""}${to === "cancelled" ? " tcw-btn--danger" : ""}`}
                              onClick={() => apply(to, rowLabel(r.status, to), [r.id], false, r.id)}>
                              {rowLabel(r.status, to)}{mails(to, [r.id]) > 0 && <MailMark />}
                            </button>
                          ))}
                        </fieldset>
                        {outcome?.row === r.id && message(outcome)}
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
      </TableScroll>
      {/* Sticky under the table: the bar and its message stay in view while scrolling the rows. */}
      <div className="bulk-dock" ref={dock}>
        {editable && chosen.length > 0 && (
          <fieldset className="bulk-bar">
            <legend>{chosen.length} ausgewählt</legend>
            {ACTIONS.map((a) => {
              const ids = fitting(a.to);
              return ids.length > 0 && (
                <button key={a.to} type="button" className={`tcw-btn${a.to === "cancelled" ? " tcw-btn--danger" : ""}`} onClick={() => apply(a.to, a.label, ids)}>
                  {a.label}{ids.length < chosen.length && ` (${ids.length})`}{mails(a.to, ids) > 0 && <MailMark />}
                </button>
              );
            })}
            <button type="button" className="tcw-btn bulk-bar__clear" onClick={() => { setPicked(new Set()); if (outcome?.row === undefined) { setOutcome(null); } all.current?.focus(); }}>Auswahl aufheben</button>
          </fieldset>
        )}
        {/* A row the filter no longer shows takes its message here. */}
        {outcome && (outcome.row === undefined || !shown.some((r) => r.id === outcome.row)) && message(outcome)}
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
        {targets.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.load})</option>)}
      </select>
      <button type="button" className="tcw-btn" aria-label={`${name} verschieben, schickt Mail`} aria-disabled={to === ""}
        onClick={() => { if (to) void onMove(Number(to)).then((done) => { if (done) setTo(""); }); }}>
        Verschieben<MailIcon />
      </button>
    </span>
  );
}
