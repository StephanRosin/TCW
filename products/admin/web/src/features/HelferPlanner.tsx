/**
 * Helfer: Schichtplaner für Anlässe mit Verfügbarkeiten (Waidcup). Pro Tag links die noch nicht
 * Eingeteilten, rechts die Schichten mit Aufgabenbedarf. Einteilen per Auswahlfeld (tastaturbedienbar);
 * erst „Einteilung veröffentlichen“ macht den Plan sichtbar und verschickt die Mails.
 */
import { useEffect, useRef, useState, type JSX } from "react";
import {
  helferApi, OUTSIDE_AVAILABILITY, type PlannerDay, type PlannerEvent, type PlannerRegistration, type PlannerShift, type Task,
} from "../api/helferClient.js";
import { ApiError } from "../api/adminClient.js";
import { LoadError, StatusMessage } from "../components/Status.js";
import { MailMark } from "../components/Icons.js";
import { useAsync } from "../useAsync.js";
import { useMutation } from "../useMutation.js";

const dayLabel = (iso: string): string =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("de-CH", { weekday: "short", day: "numeric", month: "numeric", timeZone: "UTC" });

/** Select value of a place in the plan: "shift:task", "shift:" or "" for not assigned. */
/** Stable ref callback: React calls it once on mount (an inline one would refocus on every render). */
const focusOnMount = (el: HTMLElement | null): void => el?.focus();

/** "Früh · Bar" for a place key, so a refusal names what was refused. */
function placeName(day: PlannerDay, value: string): string {
  const { shiftId, taskId } = parsePlace(value);
  const shift = day.shifts.find((x) => x.id === shiftId);
  if (!shift) return "nicht eingeteilt";
  const task = shift.needs.find((n) => n.taskId === taskId)?.task;
  return task ? `${shift.label} · ${task}` : shift.label;
}

const placeKey = (shiftId: number | null, taskId: number | null): string => (shiftId === null ? "" : `${shiftId}:${taskId ?? ""}`);
function parsePlace(value: string): { shiftId: number | null; taskId: number | null } {
  if (value === "") return { shiftId: null, taskId: null };
  const [shift, task] = value.split(":");
  return { shiftId: Number(shift), taskId: task ? Number(task) : null };
}

function availability(r: PlannerRegistration, day: PlannerDay): string {
  if (r.wholeDay) return "Ganzer Tag";
  return day.windows.filter((w) => r.windowIds.includes(w.id)).map((w) => w.label).join(", ") || "–";
}

/** All places of the day as options; full places stay selectable only for whoever already holds them. */
/** Arrow keys on a closed select change its value step by step: commit only once the choice rests. */
const SETTLE_MS = 500;

function PlaceSelect({ r, day, disabled, held, onChange }: Readonly<{ r: PlannerRegistration; day: PlannerDay; disabled: boolean; held: boolean; onChange: (value: string) => void }>): JSX.Element {
  const saved = placeKey(r.plannedShiftId, r.plannedTaskId);
  const [current, setCurrent] = useState(saved);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Back to the saved place after a reload or when a refusal at the row is closed.
  useEffect(() => setCurrent(saved), [saved, held]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const choose = (value: string): void => {
    setCurrent(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { if (value !== saved) onChange(value); }, SETTLE_MS);
  };
  const option = (s: PlannerShift, taskId: number | null, text: string, full: boolean): JSX.Element => {
    const key = placeKey(s.id, taskId);
    return <option key={key} value={key} disabled={full && key !== current}>{text}</option>;
  };
  return (
    <>
      <select aria-label={`Einteilung ${r.name}`} data-reg={r.id} value={current} disabled={disabled} onChange={(e) => choose(e.target.value)}>
        <option value="">nicht eingeteilt</option>
        {day.shifts.map((s) => (
          <optgroup key={s.id} label={`${s.label} ${s.starts}–${s.ends}`}>
            {s.needs.length === 0
              ? option(s, null, `${s.label} (${s.planned}/${s.max})`, s.planned >= s.max)
              : s.needs.map((n) => option(s, n.taskId, `${s.label} · ${n.task} (${n.planned}/${n.count})`, n.planned >= n.count))}
          </optgroup>
        ))}
      </select>
      {/* Until the reload brings the saved place: covers the settle delay and the request. */}
      {current !== saved && <span className="plan-row__saving hint">Speichert …</span>}
    </>
  );
}

/** Grenzen wie im Server (setShiftNeeds). */
const MIN_NEED = 1;
const MAX_NEED = 99;

function NeedsEditor({ shift, tasks, onSaved }: Readonly<{ shift: PlannerShift; tasks: Task[]; onSaved: () => void }>): JSX.Element {
  // Anzahl als Text: ein geleertes Feld bleibt leer statt zu 0 zu werden.
  const [rows, setRows] = useState(shift.needs.map((n) => ({ taskId: n.taskId, count: String(n.count) })));
  const { status, busy, run, fail } = useMutation(onSaved);
  const save = (): void => {
    const needs = rows.map((r) => ({ taskId: r.taskId, count: Number(r.count) }));
    if (rows.some((r) => !/^\d+$/.test(r.count)) || needs.some((n) => n.count < MIN_NEED || n.count > MAX_NEED)) {
      fail(`Bitte bei jeder Aufgabe eine Anzahl von ${MIN_NEED} bis ${MAX_NEED} eingeben.`);
      return;
    }
    void run(() => helferApi.setNeeds(shift.id, needs), "Bedarf gespeichert.");
  };
  const active = tasks.filter((t) => t.active);
  const free = active.filter((t) => !rows.some((r) => r.taskId === t.id));
  return (
    <details className="needs-editor">
      <summary>Bedarf bearbeiten</summary>
      {rows.map((row, i) => (
        <div key={row.taskId} className="toolbar">
          <span>{tasks.find((t) => t.id === row.taskId)?.name}</span>
          <input type="number" min={MIN_NEED} max={MAX_NEED} value={row.count} aria-label="Anzahl"
            onChange={(e) => setRows(rows.map((r, j) => (j === i ? { ...r, count: e.target.value } : r)))} />
          <button type="button" className="tcw-btn" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Entfernen</button>
        </div>
      ))}
      <div className="toolbar">
        {free.length > 0 && (
          <select aria-label="Aufgabe hinzufügen" value="" onChange={(e) => setRows([...rows, { taskId: Number(e.target.value), count: "1" }])}>
            <option value="">Aufgabe hinzufügen …</option>
            {free.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
        <button type="button" className="tcw-btn tcw-btn--primary" disabled={busy} onClick={save}>Speichern</button>
      </div>
      <StatusMessage status={status} />
    </details>
  );
}

function DayPlan({ dayId, days, tasks, editable, onChanged }: Readonly<{ dayId: number; days: { id: number; label: string }[]; tasks: Task[]; editable: boolean; onChanged: () => void }>): JSX.Element {
  const { data: day, error, reload } = useAsync(() => helferApi.day(dayId));
  const refresh = (): void => { reload(); onChanged(); };
  const { status, busy, run } = useMutation(refresh);
  // Refusals show at the helper's row, where the admin is looking (a long day is scrolled).
  const [notes, setNotes] = useState<Record<number, { text: string; override?: string }>>({});
  const focusReg = useRef<number | null>(null);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  // "Abbrechen" in the publish prompt hands focus back to the publish button when it mounts again.
  const publishRef = useRef(false);
  // The row moves between lists and its select is new: give it the focus back once the plan reloaded.
  useEffect(() => {
    if (focusReg.current === null || !day) return;
    const lost = document.activeElement === null || document.activeElement === document.body;
    // Only when the remount dropped it: if the admin already moved on, leave focus where it is.
    if (lost) document.querySelector<HTMLSelectElement>(`select[data-reg="${focusReg.current}"]`)?.focus();
    focusReg.current = null;
  }, [day]);
  const [windowFilter, setWindowFilter] = useState("");
  const [copyFrom, setCopyFrom] = useState("");
  const [nameFilter, setNameFilter] = useState("");
  if (error) return <LoadError text={error} onRetry={reload} />;
  if (!day) return <p className="hint">Lädt …</p>;

  const note = (id: number, value: { text: string; override?: string } | null): void =>
    setNotes((all) => {
      const next = { ...all };
      if (value) next[id] = value;
      else delete next[id];
      return next;
    });
  const place = (r: PlannerRegistration, value: string, override = false): void => {
    note(r.id, null);
    void (async () => {
      try {
        await helferApi.assign({ registrationId: r.id, ...parsePlace(value), override });
      } catch (e) {
        const text = e instanceof Error ? e.message : String(e);
        const named = `${placeName(day, value)}: ${text}`;
        note(r.id, e instanceof ApiError && text === OUTSIDE_AVAILABILITY ? { text: named, override: value } : { text: named });
      }
      focusReg.current = r.id;
      refresh();
    })();
  };
  const registered = day.registrations.filter((r) => r.status === "registered");
  const needle = nameFilter.trim().toLowerCase();
  const open = registered.filter((r) => r.plannedShiftId === null
    && (windowFilter === "" || r.wholeDay || r.windowIds.includes(Number(windowFilter)))
    && (needle === "" || r.name.toLowerCase().includes(needle)));
  const reserve = day.registrations.filter((r) => r.status === "waitlisted");
  const unplanned = registered.filter((r) => r.plannedShiftId === null).length;
  const row = (r: PlannerRegistration): JSX.Element => {
    const n = notes[r.id];
    return (
      <li key={r.id} className={`plan-row${r.changed ? " is-changed" : ""}`}>
        <span className="plan-row__name">
          {r.name}
          {!r.verified && <span className="badge" title="Angemeldet, bevor das Gerät per Mail bestätigt war. Nur zur Information, du musst nichts freigeben.">Gerät bei Anmeldung unbestätigt</span>}
          {r.changed && <span className="badge">geändert</span>}
        </span>
        <span className="plan-row__meta">{r.team ?? "kein Team"} · {availability(r, day)}{r.note && ` · „${r.note}“`}</span>
        {editable && <PlaceSelect r={r} day={day} disabled={busy} held={n !== undefined} onChange={(v) => place(r, v)} />}
        {n && (
          <div className="plan-row__note msg msg--err" role="alert">
            {n.text}{" "}
            {n.override !== undefined && <button type="button" className="tcw-btn" onClick={() => place(r, n.override!, true)}>Trotzdem einteilen</button>}{" "}
            <button type="button" className="tcw-btn" onClick={() => { note(r.id, null); document.querySelector<HTMLSelectElement>(`select[data-reg="${r.id}"]`)?.focus(); }}>{n.override === undefined ? "OK" : "Abbrechen"}</button>
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="planner" ref={top}>
      <div className="toolbar">
        <strong tabIndex={-1} className="planner__title">{day.event}, {dayLabel(day.day)}</strong>
        {/* Three separate things: who still needs a shift, what is not yet published (mails), the day's need. */}
        <span className="hint">
          {unplanned} nicht eingeteilt · {day.unpublished === 0 ? "keine unveröffentlichten Änderungen" : `${day.unpublished} unveröffentlicht`}
          {" · "}{registered.length} eingetragen{day.need === null ? "" : ` von ${day.need} gebraucht`} · {reserve.length} auf Reserve
        </span>
        {editable && (
          confirmPublish ? (
            <span className="toolbar">
              <span>{day.unpublished} {day.unpublished === 1 ? "Person bekommt" : "Personen bekommen"} eine Mail.</span>
              <button type="button" className="tcw-btn tcw-btn--primary" disabled={busy} ref={focusOnMount}
                onClick={() => void run(async () => {
                  await helferApi.publish(day.id);
                  setConfirmPublish(false);
                  top.current?.querySelector<HTMLElement>(".planner__title")?.focus();
                }, "Einteilung veröffentlicht. Die Mails sind unterwegs.")}>Jetzt veröffentlichen<MailMark /></button>
              <button type="button" className="tcw-btn" onClick={() => { setConfirmPublish(false); publishRef.current = true; }}>Abbrechen</button>
            </span>
          ) : (
            <button type="button" className="tcw-btn tcw-btn--primary" disabled={busy || day.unpublished === 0} onClick={() => setConfirmPublish(true)}
              ref={(el) => { if (el && publishRef.current) { publishRef.current = false; el.focus(); } }}>
              {publishLabel(day.unpublished, registered.some((r) => r.shiftId !== null))}
            </button>
          )
        )}
      </div>
      <StatusMessage status={status} />
      <div className="planner__cols">
        <section>
          <h3>Nicht eingeteilt ({open.length})</h3>
          <div className="toolbar">
            <input type="search" aria-label="Nicht Eingeteilte nach Name filtern" placeholder="Name filtern" value={nameFilter} onChange={(e) => setNameFilter(e.target.value)} />
            {day.windows.length > 0 && (
              <select aria-label="Nach Zeitfenster filtern" value={windowFilter} onChange={(e) => setWindowFilter(e.target.value)}>
                <option value="">alle Zeitfenster</option>
                {day.windows.map((w) => <option key={w.id} value={w.id}>{w.label} {w.starts}–{w.ends}</option>)}
              </select>
            )}
          </div>
          <ul className="plan-list">{open.map(row)}</ul>
          {reserve.length > 0 && (
            <>
              <h3>Reserve ({reserve.length})</h3>
              <p className="hint">Die Reserve wird hier nicht eingeteilt. Nachrücken unter Anlässe → Helfer mit „Nachrücken“; die Reihenfolge bleibt erhalten.</p>
              <ul className="plan-list">{reserve.map((r) => (
                <li key={r.id} className="plan-row"><span className="plan-row__name">{r.name}</span><span className="plan-row__meta">{r.team ?? "kein Team"} · {availability(r, day)}</span></li>
              ))}</ul>
            </>
          )}
        </section>
        <section>
          <h3>Schichten</h3>
          {day.shifts.length === 0 && <p className="hint">Für diesen Tag gibt es noch keine Schichten.</p>}
          {day.shifts.map((s) => (
            <div key={s.id} className="plan-shift">
              <div className="plan-shift__head"><strong>{s.label}</strong> {s.starts}–{s.ends} <span className="hint">{s.planned} eingeteilt · maximal {s.max} Plätze</span></div>
              {s.needs.length > 0 && (
                <div className="hint">
                  {s.needs.map((n) => `${n.planned >= n.count ? "✓" : "!"} ${n.task} ${n.planned} von ${n.count} besetzt`).join(" · ")}
                </div>
              )}
              <ul className="plan-list">{registered.filter((r) => r.plannedShiftId === s.id).map(row)}</ul>
              {editable && <NeedsEditor key={s.needs.map((n) => `${n.taskId}:${n.count}`).join()} shift={s} tasks={tasks} onSaved={refresh} />}
            </div>
          ))}
          {editable && days.length > 1 && (
            <div className="toolbar">
              <select aria-label="Bedarf übernehmen von" value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
                <option value="">Bedarf übernehmen von …</option>
                {days.filter((d) => d.id !== day.id).map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
              </select>
              <button type="button" className="tcw-btn" disabled={busy || copyFrom === ""}
                onClick={() => {
                  let copied = 0;
                  void run(async () => { copied = (await helferApi.copyNeeds(day.id, Number(copyFrom))).copied; },
                    () => (copied === 0 ? { info: "Nichts übernommen: Der andere Tag hat keine Schicht mit gleichem Namen und gleichen Zeiten, für die Bedarf erfasst ist." } : "Bedarf übernommen (gleiche Schichtzeiten)."));
                }}>Übernehmen</button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function TaskCatalogue({ tasks, editable, onChanged }: Readonly<{ tasks: Task[]; editable: boolean; onChanged: () => void }>): JSX.Element {
  const [name, setName] = useState("");
  const { status, busy, run } = useMutation(onChanged);
  return (
    <section>
      <h2>Aufgaben</h2>
      <p className="hint">Wiederverwendbar über Anlässe und Saisons. Deaktivierte Aufgaben bleiben an alten Einteilungen, sind aber nicht mehr wählbar.</p>
      <table className="grid">
        <thead><tr><th>Aufgabe</th><th>Status</th>{editable && <th><span className="sr-only">Aktionen</span></th>}</tr></thead>
        <tbody>
          {tasks.map((t) => (
            <tr key={t.id}>
              <td>{t.name}</td>
              <td>{t.active ? "aktiv" : "deaktiviert"}</td>
              {editable && (
                <td>
                  <button type="button" className="tcw-btn" disabled={busy}
                    onClick={() => void run(() => helferApi.saveTask({ ...t, active: !t.active }), t.active ? "Aufgabe deaktiviert." : "Aufgabe aktiviert.")}>
                    {t.active ? "Deaktivieren" : "Aktivieren"}
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {editable && (
        <form className="toolbar" onSubmit={(e) => { e.preventDefault(); void run(async () => { await helferApi.saveTask({ name, sort: tasks.length }); setName(""); }, "Aufgabe angelegt."); }}>
          <input aria-label="Neue Aufgabe" placeholder="Neue Aufgabe, z. B. Grill" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="tcw-btn tcw-btn--primary" disabled={busy || name.trim() === ""}>Anlegen</button>
        </form>
      )}
      <StatusMessage status={status} />
    </section>
  );
}

/** `dayId` lives in Helfer.tsx, so switching to the events and back keeps the chosen day. */
/** "Alles veröffentlicht" only once something was published; before the first assignment there is simply nothing to send. */
function publishLabel(unpublished: number, anyPublished: boolean): JSX.Element | string {
  if (unpublished > 0) return <>Einteilung veröffentlichen ({unpublished})<MailMark /></>;
  return anyPublished ? "Alles veröffentlicht" : "Nichts zu veröffentlichen";
}

export function HelferPlanner({ season, picker, editable, dayId, setDayId }: Readonly<{
  season: number; picker: JSX.Element; editable: boolean; dayId: number | null; setDayId: (id: number | null) => void;
}>): JSX.Element {
  const events = useAsync(() => helferApi.planner(season));
  const tasks = useAsync(() => helferApi.tasks());
  const list: PlannerEvent[] = events.data ?? [];
  const open = (n: number): string => (n ? ` (${n} unveröffentlicht)` : "");
  const days = list.flatMap((e) => e.days.map((d) => ({ id: d.id, label: `${e.name}, ${dayLabel(d.day)}${open(d.unpublished)}` })));

  return (
    <div>
      <section>
        <h2>Schichtplaner</h2>
        <p className="hint">Für Anlässe, bei denen Helfer nur ihre Verfügbarkeit melden. Änderungen bleiben ein Entwurf, bis du die Einteilung veröffentlichst; dann bekommt jede betroffene Person eine Mail.</p>
        <div className="toolbar">
          {picker}
          <select aria-label="Tag" value={dayId ?? ""} onChange={(e) => setDayId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Tag wählen …</option>
            {days.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
          </select>
        </div>
        {events.error && <LoadError text={events.error} onRetry={events.reload} />}
        {tasks.error && <LoadError text={`Aufgaben konnten nicht geladen werden: ${tasks.error}`} onRetry={tasks.reload} />}
        {!events.loading && days.length === 0 && <p className="hint">In dieser Saison gibt es keine Anlässe mit Verfügbarkeiten.</p>}
        {dayId !== null && days.some((d) => d.id === dayId) && <DayPlan key={dayId} dayId={dayId} days={days} tasks={tasks.data ?? []} editable={editable} onChanged={events.reload} />}
      </section>
      <TaskCatalogue tasks={tasks.data ?? []} editable={editable} onChanged={() => { tasks.reload(); events.reload(); }} />
    </div>
  );
}
