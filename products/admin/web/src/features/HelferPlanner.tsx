/**
 * Helfer: Schichtplaner für Anlässe mit Verfügbarkeiten (Waidcup). Pro Tag links die noch nicht
 * Eingeteilten, rechts die Schichten mit Aufgabenbedarf. Einteilen per Auswahlfeld (tastaturbedienbar);
 * erst „Einteilung veröffentlichen“ macht den Plan sichtbar und verschickt die Mails.
 */
import { useState, type JSX } from "react";
import {
  helferApi, OUTSIDE_AVAILABILITY, type PlannerDay, type PlannerEvent, type PlannerRegistration, type PlannerShift, type Task,
} from "../api/helferClient.js";
import { ApiError } from "../api/adminClient.js";
import { StatusMessage } from "../components/Status.js";
import { useAsync } from "../useAsync.js";
import { useMutation } from "../useMutation.js";

const dayLabel = (iso: string): string =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("de-CH", { weekday: "short", day: "numeric", month: "numeric", timeZone: "UTC" });

/** Select value of a place in the plan: "shift:task", "shift:" or "" for not assigned. */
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
function PlaceSelect({ r, day, disabled, onChange }: Readonly<{ r: PlannerRegistration; day: PlannerDay; disabled: boolean; onChange: (value: string) => void }>): JSX.Element {
  const current = placeKey(r.plannedShiftId, r.plannedTaskId);
  const option = (s: PlannerShift, taskId: number | null, text: string, full: boolean): JSX.Element => {
    const key = placeKey(s.id, taskId);
    return <option key={key} value={key} disabled={full && key !== current}>{text}</option>;
  };
  return (
    <select aria-label={`Einteilung ${r.name}`} value={current} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">nicht eingeteilt</option>
      {day.shifts.map((s) => (
        <optgroup key={s.id} label={`${s.label} ${s.starts}–${s.ends}`}>
          {s.needs.length === 0
            ? option(s, null, `${s.label} (${s.planned}/${s.max})`, s.planned >= s.max)
            : s.needs.map((n) => option(s, n.taskId, `${s.label} · ${n.task} (${n.planned}/${n.count})`, n.planned >= n.count))}
        </optgroup>
      ))}
    </select>
  );
}

function NeedsEditor({ shift, tasks, onSaved }: Readonly<{ shift: PlannerShift; tasks: Task[]; onSaved: () => void }>): JSX.Element {
  const [rows, setRows] = useState(shift.needs.map((n) => ({ taskId: n.taskId, count: n.count })));
  const { status, busy, run } = useMutation(onSaved);
  const active = tasks.filter((t) => t.active);
  const free = active.filter((t) => !rows.some((r) => r.taskId === t.id));
  return (
    <details className="needs-editor">
      <summary>Bedarf bearbeiten</summary>
      {rows.map((row, i) => (
        <div key={row.taskId} className="toolbar">
          <span>{tasks.find((t) => t.id === row.taskId)?.name}</span>
          <input type="number" min={1} max={99} value={row.count} aria-label="Anzahl"
            onChange={(e) => setRows(rows.map((r, j) => (j === i ? { ...r, count: Number(e.target.value) } : r)))} />
          <button type="button" className="tcw-btn" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Entfernen</button>
        </div>
      ))}
      <div className="toolbar">
        {free.length > 0 && (
          <select aria-label="Aufgabe hinzufügen" value="" onChange={(e) => setRows([...rows, { taskId: Number(e.target.value), count: 1 }])}>
            <option value="">Aufgabe hinzufügen …</option>
            {free.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
        <button type="button" className="tcw-btn tcw-btn--primary" disabled={busy}
          onClick={() => void run(() => helferApi.setNeeds(shift.id, rows), "Bedarf gespeichert.")}>Speichern</button>
      </div>
      <StatusMessage status={status} />
    </details>
  );
}

function DayPlan({ dayId, days, tasks, editable, onChanged }: Readonly<{ dayId: number; days: { id: number; label: string }[]; tasks: Task[]; editable: boolean; onChanged: () => void }>): JSX.Element {
  const { data: day, error, reload } = useAsync(() => helferApi.day(dayId));
  const refresh = (): void => { reload(); onChanged(); };
  const { status, busy, run, fail } = useMutation(refresh);
  const [outside, setOutside] = useState<{ r: PlannerRegistration; value: string } | null>(null);
  const [windowFilter, setWindowFilter] = useState("");
  const [copyFrom, setCopyFrom] = useState("");
  if (error) return <div className="msg msg--err">{error}</div>;
  if (!day) return <p className="hint">Lädt …</p>;

  const place = (r: PlannerRegistration, value: string, override = false): void => {
    setOutside(null);
    void (async () => {
      try {
        await helferApi.assign({ registrationId: r.id, ...parsePlace(value), override });
        refresh();
      } catch (e) {
        if (e instanceof ApiError && e.message === OUTSIDE_AVAILABILITY) setOutside({ r, value });
        else fail(e instanceof Error ? e.message : String(e));
      }
    })();
  };
  const registered = day.registrations.filter((r) => r.status === "registered");
  const open = registered.filter((r) => r.plannedShiftId === null
    && (windowFilter === "" || r.wholeDay || r.windowIds.includes(Number(windowFilter))));
  const reserve = day.registrations.filter((r) => r.status === "waitlisted");
  const row = (r: PlannerRegistration): JSX.Element => (
    <li key={r.id} className={`plan-row${r.changed ? " is-changed" : ""}`}>
      <span className="plan-row__name">{r.name}{!r.verified && <span className="badge" title="Von einem nicht bestätigten Gerät angemeldet">unbestätigt</span>}</span>
      <span className="plan-row__meta">{r.team ?? "kein Team"} · {availability(r, day)}{r.note && ` · „${r.note}“`}</span>
      {editable && <PlaceSelect r={r} day={day} disabled={busy} onChange={(v) => place(r, v)} />}
    </li>
  );

  return (
    <div className="planner">
      <div className="toolbar">
        <strong>{day.event}, {dayLabel(day.day)}</strong>
        <span className="hint">{registered.length} eingetragen{day.need === null ? "" : ` von ${day.need} gebraucht`} · {reserve.length} auf Reserve</span>
        {editable && (
          <button type="button" className="tcw-btn tcw-btn--primary" disabled={busy || day.unpublished === 0}
            onClick={() => void run(() => helferApi.publish(day.id), "Einteilung veröffentlicht. Die Mails sind unterwegs.")}>
            {day.unpublished === 0 ? "Alles veröffentlicht" : `Einteilung veröffentlichen (${day.unpublished})`}
          </button>
        )}
      </div>
      <StatusMessage status={status} />
      {outside && (
        <div className="msg msg--err" role="alert">
          {outside.r.name}: {OUTSIDE_AVAILABILITY}{" "}
          <button type="button" className="tcw-btn" onClick={() => place(outside.r, outside.value, true)}>Trotzdem einteilen</button>{" "}
          <button type="button" className="tcw-btn" onClick={() => setOutside(null)}>Abbrechen</button>
        </div>
      )}
      <div className="planner__cols">
        <section>
          <h3>Nicht eingeteilt ({open.length})</h3>
          {day.windows.length > 0 && (
            <select aria-label="Nach Zeitfenster filtern" value={windowFilter} onChange={(e) => setWindowFilter(e.target.value)}>
              <option value="">alle Zeitfenster</option>
              {day.windows.map((w) => <option key={w.id} value={w.id}>{w.label} {w.starts}–{w.ends}</option>)}
            </select>
          )}
          <ul className="plan-list">{open.map(row)}</ul>
          {reserve.length > 0 && (
            <>
              <h3>Reserve ({reserve.length})</h3>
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
              <div className="plan-shift__head"><strong>{s.label}</strong> {s.starts}–{s.ends} <span className="hint">{s.planned}/{s.max}</span></div>
              {s.needs.length > 0 && <div className="hint">{s.needs.map((n) => `${n.task} ${n.planned}/${n.count}`).join(" · ")}</div>}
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
                onClick={() => void run(() => helferApi.copyNeeds(day.id, Number(copyFrom)), "Bedarf übernommen (gleiche Schichtzeiten).")}>Übernehmen</button>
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
        <thead><tr><th>Aufgabe</th><th>Status</th>{editable && <th />}</tr></thead>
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

export function HelferPlanner({ editable }: Readonly<{ editable: boolean }>): JSX.Element {
  const [season, setSeason] = useState(new Date().getFullYear());
  const events = useAsync(() => helferApi.planner(season));
  const tasks = useAsync(() => helferApi.tasks());
  const [dayId, setDayId] = useState<number | null>(null);
  const list: PlannerEvent[] = events.data ?? [];
  const days = list.flatMap((e) => e.days.map((d) => ({ id: d.id, label: `${e.name}, ${dayLabel(d.day)}${d.unpublished ? ` (${d.unpublished} offen)` : ""}` })));
  const changeSeason = (value: number): void => { setSeason(value); setDayId(null); setTimeout(events.reload); };

  return (
    <div>
      <section>
        <h2>Schichtplaner</h2>
        <p className="hint">Für Anlässe, bei denen Helfer nur ihre Verfügbarkeit melden. Änderungen bleiben ein Entwurf, bis du die Einteilung veröffentlichst; dann bekommt jede betroffene Person eine Mail.</p>
        <div className="toolbar">
          <label>Saison <input type="number" min={2000} max={2100} value={season} onChange={(e) => changeSeason(Number(e.target.value))} /></label>
          <select aria-label="Tag" value={dayId ?? ""} onChange={(e) => setDayId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Tag wählen …</option>
            {days.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
          </select>
        </div>
        {events.error && <div className="msg msg--err">{events.error}</div>}
        {!events.loading && days.length === 0 && <p className="hint">In dieser Saison gibt es keine Anlässe mit Verfügbarkeiten.</p>}
        {dayId !== null && <DayPlan key={dayId} dayId={dayId} days={days} tasks={tasks.data ?? []} editable={editable} onChanged={events.reload} />}
      </section>
      <TaskCatalogue tasks={tasks.data ?? []} editable={editable} onChanged={() => { tasks.reload(); events.reload(); }} />
    </div>
  );
}
