/**
 * Helfer: Anlässe mit Tagen, Schichten und (bei Verfügbarkeiten) Zeitfenstern anlegen und ändern.
 * Was angemeldete Helfer schon wissen (Zeit, Datum, Modus), lehnt der Server ab; die Meldung steht
 * dann an der Zeile, die geändert werden sollte. Knöpfe bleiben während des Speicherns bedienbar
 * (ein deaktivierter Knopf verliert den Fokus); ein zweiter Klick wird ignoriert.
 */
import { useEffect, useRef, useState, type FormEvent, type JSX, type KeyboardEvent } from "react";
import { helferApi, type AdminDay, type AdminEvent, type AdminShift, type AdminWindow, type EventInput } from "../api/helferClient.js";
import { LoadError, StatusMessage } from "../components/Status.js";
import { TableScroll } from "../components/TableScroll.js";
import { EyeIcon, EyeOffIcon, LockIcon, LockOpenIcon, PencilIcon } from "../components/Icons.js";
import { TimeField } from "../components/TimeField.js";
import { HelferAdd } from "./HelferAdd.js";
import { HelferRegistrations } from "./HelferRegistrations.js";
import { useAsync } from "../useAsync.js";
import { useMutation } from "../useMutation.js";

const dayLabel = (iso: string): string =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("de-CH", { weekday: "short", day: "numeric", month: "numeric", year: "numeric", timeZone: "UTC" });

/** ISO instant ↔ "YYYY-MM-DDTHH:MM" in the browser's zone. */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
const MAX_YEAR = 9999;
/** undefined: kein gültiges Datum (z. B. fünfstelliges Jahr); toISOString würde einen RangeError werfen. */
function fromLocalInput(value: string): string | null | undefined {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) || d.getFullYear() > MAX_YEAR ? undefined : d.toISOString();
}
/** Number fields keep their text, so they can be emptied while typing; "" goes to the server as NaN and is refused there. */
const num = (text: string): number => (text.trim() === "" ? Number.NaN : Number(text));
const TITLE_ID = "helfer-event-title";
/** Title and the first control below it in view (focus alone may leave the form under the fold), then focus the title. */
const focusTitle = (): void => {
  setTimeout(() => {
    const title = document.getElementById(TITLE_ID);
    title?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    title?.focus({ preventScroll: true });
  });
};
/** Today as YYYY-MM-DD in the browser's zone, to tell past days from coming ones. */
const today = (): string => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

/**
 * Belegung statt Verlauf (1.3): taken counts the occupying statuses, waitlist the reserve; cancelled rows only stay
 * in `registrations` (history, locks, delete). On a past day "erledigt" is what was done, "noch zu prüfen" the rows
 * still registered; not_needed/no_show occupy a place but never count as done.
 */
type Counts = Pick<AdminDay, "taken" | "waitlist" | "registered" | "completed">;
const countText = (c: Counts, past: boolean): string => (past
  ? `${c.completed} erledigt${c.registered > 0 ? ` · ${c.registered} noch zu prüfen` : ""}`
  : `${c.taken} belegt${c.waitlist ? ` · ${c.waitlist} Reserve` : ""}`);
const dayCounts = (d: Counts & Pick<AdminDay, "day">, now = today()): string => countText(d, d.day < now);
/** The event over all its days: per-day registrations add up (one person on two days counts twice). */
function eventCounts(e: Pick<AdminEvent, "days">, now = today()): string {
  if (e.days.length === 0) return "–";
  const sum = (k: keyof Counts): number => e.days.reduce((n, d) => n + d[k], 0);
  return countText({ taken: sum("taken"), waitlist: sum("waitlist"), registered: sum("registered"), completed: sum("completed") }, e.days.every((d) => d.day < now));
}

type EventDraft = Omit<EventInput, "points" | "cancelCutoffHours"> & { points: string; cancelCutoffHours: string };
const toDraft = (e: EventInput): EventDraft => ({ ...e, points: String(e.points), cancelCutoffHours: String(e.cancelCutoffHours) });
const blank = (season: number): EventInput => ({
  season, name: "", description: "", location: "", link: "", points: 1, mode: "direct", visible: false, cancelCutoffHours: 48, signupsCloseAt: null,
});

function EventForm({ initial, locked, onSaved, onDeleted }: Readonly<{
  initial: EventInput; locked: boolean; onSaved: (id: number, created: boolean) => void; onDeleted?: () => void;
}>): JSX.Element {
  const [e, setE] = useState(() => toDraft(initial));
  // The overview toggles these two; take them over without dropping what is typed here.
  // One effect per field: toggling one must not reset a typed value of the other.
  useEffect(() => setE((x) => ({ ...x, visible: initial.visible })), [initial.visible]);
  useEffect(() => setE((x) => ({ ...x, signupsCloseAt: initial.signupsCloseAt })), [initial.signupsCloseAt]);
  const { status, busy, run } = useMutation();
  const set = <K extends keyof EventDraft>(key: K, value: EventDraft[K]): void => setE((x) => ({ ...x, [key]: value }));
  // A half-typed date reads as empty and clears the closing time; the time of day comes back with the date.
  const closeTime = useRef("23:59");
  const closeLocal = toLocalInput(e.signupsCloseAt);
  useEffect(() => { if (closeLocal) closeTime.current = closeLocal.slice(11); }, [closeLocal]);
  const [closeError, setCloseError] = useState("");
  /** "" leert den Anmeldeschluss; ein ungültiges Datum ändert nichts und meldet sich am Feld. */
  const setClose = (local: string): void => {
    const iso = fromLocalInput(local);
    setCloseError(iso === undefined ? "Bitte ein gültiges Datum eingeben." : "");
    if (iso !== undefined) set("signupsCloseAt", iso);
  };
  const submit = (ev: FormEvent): void => {
    ev.preventDefault();
    if (busy) return;
    void run(async () => {
      const { id } = await helferApi.saveEvent({ ...e, points: num(e.points), cancelCutoffHours: num(e.cancelCutoffHours) });
      onSaved(id, e.id === undefined);
    }, e.id ? "Anlass gespeichert." : "Anlass angelegt.");
  };
  const remove = (): void => {
    if (busy || !window.confirm(`Anlass „${initial.name}“ mit allen Tagen und Schichten löschen?`)) return;
    void run(async () => { await helferApi.deleteEvent(e.id!); onDeleted?.(); }, "Anlass gelöscht.");
  };
  return (
    <form className="event-form" onSubmit={submit}>
      <label>Name <input required maxLength={120} value={e.name} onChange={(x) => set("name", x.target.value)} /></label>
      <label className="event-form__wide">Beschreibung <textarea maxLength={2000} rows={3} value={e.description} onChange={(x) => set("description", x.target.value)} /></label>
      <label className="event-form__wide"><span>Link zur Vereinsseite</span>
        <input type="url" inputMode="url" maxLength={500} placeholder="https://www.tcwaidberg.ch/…" value={e.link} onChange={(x) => set("link", x.target.value)} />
      </label>
      <label>Punkte <input type="number" min={0} max={20} step={0.5} value={e.points} onChange={(x) => set("points", x.target.value)} /></label>
      <label><span>Modus</span>
        <select value={e.mode} disabled={locked} onChange={(x) => set("mode", x.target.value as EventInput["mode"])}
          aria-describedby={locked ? "mode-locked" : undefined}>
          <option value="direct">Helfer wählen selbst eine Schicht</option>
          <option value="collect">Helfer melden Zeit, du teilst ein</option>
        </select>
      </label>
      {locked && <p id="mode-locked" className="hint event-form__wide">Der Modus ist fest, weil es schon Anmeldungen gibt.</p>}
      {e.id === undefined && (
        <p className="hint event-form__wide">
          Selbst wählen passt für Opening, Green Day oder Fest. Beim Waidcup melden die Helfer ihre Zeit, und du teilst sie im Schichtplaner ein.
        </p>
      )}
      {e.id === undefined && (
        <label className="choice"><input type="checkbox" checked={e.visible} onChange={(x) => set("visible", x.target.checked)} /> <span>Für Mitglieder sichtbar</span></label>
      )}
      <details className="event-form__wide event-form__more">
        <summary>Weitere Einstellungen</summary>
        <div>
          <label>Ort <input maxLength={120} value={e.location} onChange={(x) => set("location", x.target.value)} /></label>
          <label>Abmelden bis (Stunden vorher) <input type="number" min={0} max={720} value={e.cancelCutoffHours}
            onChange={(x) => set("cancelCutoffHours", x.target.value)} /></label>
          <fieldset className="close-at">
            <legend>Anmeldeschluss</legend>
            <input type="date" aria-label="Anmeldeschluss, Datum" value={closeLocal.slice(0, 10)}
              onChange={(x) => setClose(x.target.value && `${x.target.value}T${closeTime.current}`)} />
            <TimeField label="Anmeldeschluss" value={closeLocal.slice(11)}
              disabled={!e.signupsCloseAt} onChange={(v) => setClose(v && `${closeLocal.slice(0, 10)}T${v}`)} />
            {closeError && <div className="msg msg--err" role="alert">{closeError}</div>}
          </fieldset>
        </div>
      </details>
      <div className="toolbar event-form__wide">
        <button type="submit" className="tcw-btn tcw-btn--primary">{e.id ? "Speichern" : "Anlegen"}</button>
        {e.id && onDeleted && <button type="button" className="tcw-btn tcw-btn--danger" onClick={remove}>Anlass löschen</button>}
      </div>
      <StatusMessage status={status} />
    </form>
  );
}

function shiftLoad(s: AdminShift): string {
  const reserve = s.waitlist ? `, ${s.waitlist} Reserve` : "";
  return `${s.taken}/${s.max}${reserve}`;
}

type SlotDraft = { label: string; starts: string; ends: string; min: string; max: string };

/** One shift or window as an editable table row; Enter saves; refusals show in the row below it. */
function SlotRow({ slot, kind, dayId, editable, onChanged, onDeleted }: Readonly<{
  slot: AdminShift | AdminWindow | null; kind: "shift" | "window"; dayId: number; editable: boolean; onChanged: () => void;
  /** The row disappears: its card shows the message and takes the focus. */
  onDeleted: (message: string) => void;
}>): JSX.Element {
  const shift = kind === "shift" ? (slot as AdminShift | null) : null;
  const empty: SlotDraft = { label: "", starts: "", ends: "", min: "1", max: "1" };
  const [d, setD] = useState<SlotDraft>(() => (slot
    ? { label: slot.label, starts: slot.starts, ends: slot.ends, min: String(shift?.min ?? 1), max: String(shift?.max ?? 1) }
    : empty));
  const { status, busy, run } = useMutation(onChanged);
  const set = <K extends keyof SlotDraft>(key: K, value: SlotDraft[K]): void => setD((x) => ({ ...x, [key]: value }));
  const name = slot?.label ?? (kind === "shift" ? "neue Schicht" : "neues Zeitfenster");
  const ready = d.label.trim() !== "" && d.starts !== "" && d.ends !== "";
  const dirty = slot !== null && (d.label !== slot.label || d.starts !== slot.starts || d.ends !== slot.ends
    || (shift !== null && (d.min !== String(shift.min) || d.max !== String(shift.max))));
  const save = (): void => {
    if (busy || !ready) return;
    void run(async () => {
      if (kind === "shift") await helferApi.saveShift({ id: slot?.id, dayId, label: d.label, starts: d.starts, ends: d.ends, min: num(d.min), max: num(d.max), sort: shift?.sort });
      else await helferApi.saveWindow({ id: slot?.id, dayId, label: d.label, starts: d.starts, ends: d.ends, sort: (slot as AdminWindow | null)?.sort });
      if (!slot) setD(empty);
    }, slot ? `${d.label} gespeichert.` : `${d.label} angelegt.`);
  };
  const remove = (): void => {
    if (busy || !window.confirm(`${kind === "shift" ? "Schicht" : "Zeitfenster"} „${slot!.label}“ löschen?`)) return;
    void run(async () => {
      await (kind === "shift" ? helferApi.deleteShift(slot!.id) : helferApi.deleteWindow(slot!.id));
      onDeleted(`${slot!.label} gelöscht.`);
    }, `${slot!.label} gelöscht.`);
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Enter" && ["INPUT", "SELECT"].includes((e.target as HTMLElement).tagName)) { e.preventDefault(); save(); }
  };
  const occupied = shift ? shiftLoad(shift) : `${(slot as AdminWindow | null)?.used ?? 0} gemeldet`;
  return (
    <>
      <tr onKeyDown={editable ? onKey : undefined} className={dirty ? "is-dirty" : undefined}>
        <td><input aria-label={`Bezeichnung ${name}`} maxLength={60} value={d.label} disabled={!editable} onChange={(x) => set("label", x.target.value)} /></td>
        <td><TimeField label={`Beginn ${name}`} value={d.starts} disabled={!editable} onChange={(v) => set("starts", v)} /></td>
        <td><TimeField label={`Ende ${name}`} value={d.ends} disabled={!editable} onChange={(v) => set("ends", v)} /></td>
        {kind === "shift" && <td><input aria-label={`Minimum ${name}`} type="number" min={0} max={99} value={d.min} disabled={!editable} onChange={(x) => set("min", x.target.value)} /></td>}
        {kind === "shift" && (
          <td><input aria-label={`Maximum ${name}`} type="number" min={1} max={99} value={d.max} disabled={!editable || shift?.hasNeeds}
            title={shift?.hasNeeds ? "Ergibt sich aus dem Bedarf pro Aufgabe (Schichtplaner)" : undefined} onChange={(x) => set("max", x.target.value)} /></td>
        )}
        <td className="num">{slot ? occupied : ""}</td>
        {editable && (
          <td className="toolbar">
            <button type="button" className={`tcw-btn${dirty ? " tcw-btn--primary" : ""}`} aria-label={`${slot ? "Speichern" : "Hinzufügen"}: ${name}`} aria-disabled={!ready} onClick={save}>{slot ? "Speichern" : "Hinzufügen"}</button>
            {slot && <button type="button" className="tcw-btn tcw-btn--subtle-danger" aria-label={`Löschen: ${name}`} onClick={remove}>Löschen</button>}
          </td>
        )}
      </tr>
      {status && <tr><td colSpan={kind === "shift" ? 7 : 5}><StatusMessage status={status} /></td></tr>}
    </>
  );
}

function DayCard({ event, day, open, editable, onChanged, onDeleted }: Readonly<{
  event: AdminEvent; day: AdminDay; open: boolean; editable: boolean; onChanged: () => void; onDeleted: (message: string) => void;
}>): JSX.Element {
  const [date, setDate] = useState(day.day);
  const [initiallyOpen] = useState(open); // a later second day must not fold a card someone is working in
  const [notice, setNotice] = useState("");
  const headingId = `helfer-day-${day.id}`;
  const rowDeleted = (message: string): void => { setNotice(message); setTimeout(() => document.getElementById(headingId)?.focus()); };
  const [need, setNeed] = useState(day.need === null ? "" : String(day.need));
  const { status, busy, run } = useMutation(onChanged);
  const collect = event.mode === "collect";
  const label = dayLabel(day.day);
  const saveDay = (): void => {
    if (busy) return;
    void run(() => helferApi.saveDay({ id: day.id, eventId: event.id, day: date, need: collect && need.trim() !== "" ? num(need) : null }), `${label} gespeichert.`);
  };
  const removeDay = (): void => {
    if (busy || !window.confirm(`${label} mit allen Schichten löschen?`)) return;
    void run(async () => { await helferApi.deleteDay(day.id); onDeleted(`${label} gelöscht.`); }, `${label} gelöscht.`);
  };
  const slots = (kind: "shift" | "window", list: (AdminShift | AdminWindow)[]): JSX.Element => (
    <TableScroll label={`${label}: ${kind === "shift" ? "Schichten" : "Zeitfenster"}`}>
      <table className="grid">
        <thead>
          <tr>
            <th>{kind === "shift" ? "Schicht" : "Zeitfenster"}</th><th>Beginn</th><th>Ende</th>
            {kind === "shift" && <><th>Min.</th><th>Max.</th></>}
            <th>{kind === "shift" ? "Belegt" : "Gemeldet"}</th>{editable && <th><span className="sr-only">Aktionen</span></th>}
          </tr>
        </thead>
        <tbody>
          {list.map((s) => <SlotRow key={s.id} slot={s} kind={kind} dayId={day.id} editable={editable} onChanged={onChanged} onDeleted={rowDeleted} />)}
          {editable && <SlotRow slot={null} kind={kind} dayId={day.id} editable onChanged={onChanged} onDeleted={rowDeleted} />}
        </tbody>
      </table>
    </TableScroll>
  );
  return (
    <details className="day-card" open={initiallyOpen}>
      <summary>
        <h4 id={headingId} tabIndex={-1}>{label}</h4>
        <span className="hint">
          {collect ? `${day.windows.length} Zeitfenster, ` : ""}{day.shifts.length} {day.shifts.length === 1 ? "Schicht" : "Schichten"} · {dayCounts(day)}
        </span>
      </summary>
      {editable && (
        <div className="toolbar">
          <label>Datum <input type="date" value={date} onChange={(x) => setDate(x.target.value)} /></label>
          {collect && <label>Bedarf an diesem Tag <input type="number" min={0} max={999} value={need} placeholder="Summe der Minima" onChange={(x) => setNeed(x.target.value)} /></label>}
          <button type="button" className="tcw-btn" onClick={saveDay}>Tag speichern</button>
          <button type="button" className="tcw-btn tcw-btn--danger" onClick={removeDay}>Tag löschen</button>
        </div>
      )}
      <StatusMessage status={status} />
      {notice && <output className="msg msg--ok">{notice}</output>}
      {collect && slots("window", day.windows)}
      {slots("shift", day.shifts)}
    </details>
  );
}

/** Per day: who is in, the minimum and the limit (collect: the day's need). */
function dayFill(mode: AdminEvent["mode"], d: AdminDay): { taken: number; min: number; max: number } {
  const mins = d.shifts.reduce((n, s) => n + s.min, 0);
  if (mode === "collect") return { taken: d.taken, min: d.need ?? mins, max: d.need ?? mins };
  return { taken: d.taken, min: mins, max: d.shifts.reduce((n, s) => n + s.max, 0) };
}

type Tab = "overview" | "details" | "days" | "people";

/** place: the shift ("s<id>") or day ("d<id>") "Helfer eintragen" opens with; review: the past day the list filters to. */
type Step = { text: string; tab: Tab; action: string; place?: string; review?: number };
const missing = (n: number): string => `${n} ${n === 1 ? "fehlt" : "fehlen"} bis zum Minimum.`;

/** Days without a shift, collect days without a window. */
function setupSteps(event: AdminEvent): Step[] {
  if (event.days.length === 0) return [{ text: "Der Anlass hat noch keinen Tag.", tab: "days", action: "Tag anlegen" }];
  return event.days.flatMap((d): Step[] => {
    if (d.shifts.length === 0) return [{ text: `${dayLabel(d.day)}: noch keine Schicht.`, tab: "days", action: "Schichten anlegen" }];
    if (event.mode === "collect" && d.windows.length === 0) {
      return [{ text: `${dayLabel(d.day)}: noch kein Zeitfenster, Helfer können nur „Ganzer Tag“ melden.`, tab: "days", action: "Zeitfenster anlegen" }];
    }
    return [];
  });
}

/** Direct: per shift, so a full shift does not hide an empty one. Collect: per day, the planner assigns later. Past days are over. */
function shortfallSteps(event: AdminEvent, now: string): Step[] {
  if (!event.visible) return [];
  const step = (text: string, place: string): Step => ({ text, tab: "people", action: "Helfer eintragen", place });
  return event.days.filter((d) => d.day >= now).flatMap((d) => {
    if (event.mode === "direct") return d.shifts.filter((s) => s.taken < s.min).map((s) => step(`${dayLabel(d.day)}, ${s.label}: ${missing(s.min - s.taken)}`, `s${s.id}`));
    const f = dayFill(event.mode, d);
    return d.shifts.length > 0 && f.taken < f.min ? [step(`${dayLabel(d.day)}: ${missing(f.min - f.taken)}`, `d${d.id}`)] : [];
  });
}

/** Past days whose participations are not judged yet (still "registered"): done, not needed or no-show. */
function reviewSteps(event: AdminEvent, now: string): Step[] {
  return event.days.filter((d) => d.day < now && d.registered > 0).map((d) => ({
    text: `${dayLabel(d.day)}: ${d.registered} ${d.registered === 1 ? "Teilnahme" : "Teilnahmen"} noch zu prüfen.`,
    tab: "people", action: "Teilnahmen prüfen", review: d.id,
  }));
}

/** What is missing before the event works or after it, each with the tab that fixes it. */
const nextSteps = (event: AdminEvent, now = today()): Step[] => [...setupSteps(event), ...shortfallSteps(event, now), ...reviewSteps(event, now)];

/**
 * A state with its icon; for editors a switch (tap toggles, the tooltip names the action). The word stays next to
 * the icon: the icon alone is not enough (crossed eye vs. eye, closed vs. open lock).
 */
function StateToggle({ on, editable, label, icon, text, action, onToggle }: Readonly<{
  on: boolean; editable: boolean; label: string; icon: JSX.Element; text: string; action: string; onToggle: () => void;
}>): JSX.Element {
  const cls = `state-toggle${on ? " state-toggle--on" : ""}`;
  if (!editable) return <span className={cls}>{icon}{text}</span>;
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={`${label}: ${text}, ${action}`} title={action} className={`tcw-btn ${cls}`} onClick={onToggle}>
      {icon}{text}<span className="state-toggle__action" aria-hidden="true">{action}</span>
    </button>
  );
}

function EventOverview({ event, editable, onChanged, go, onOpenPlanner }: Readonly<{
  event: AdminEvent; editable: boolean; onChanged: () => void; go: (tab: Tab, place?: string, review?: number) => void; onOpenPlanner: (dayId: number) => void;
}>): JSX.Element {
  const { status, busy, run } = useMutation(onChanged);
  const { id, registrations: _registrations, days, ...rest } = event;
  const closed = event.signupsCloseAt !== null && new Date(event.signupsCloseAt) <= new Date();
  // Saves from the event as loaded, not from a form draft; the Angaben form takes the two fields over.
  const save = (patch: Partial<EventInput>, message: string): void => {
    if (busy) return;
    void run(() => helferApi.saveEvent({ id, ...rest, ...patch }), message);
  };
  const steps = nextSteps(event);
  return (
    <div className="event-overview">
      <p className="hint">{event.points} {event.points === 1 ? "Punkt" : "Punkte"} · {event.mode === "collect" ? "Helfer melden Zeit, du teilst ein" : "Helfer wählen selbst eine Schicht"}</p>
      <dl className="event-status">
        <div>
          <dt>Für Mitglieder</dt>
          <dd>
            <StateToggle on={event.visible} editable={editable} label="Für Mitglieder"
              icon={event.visible ? <EyeIcon /> : <EyeOffIcon />} text={event.visible ? "sichtbar" : "verborgen"}
              action={event.visible ? "Ausblenden" : "Sichtbar schalten"}
              onToggle={() => save({ visible: !event.visible }, event.visible ? "Anlass ausgeblendet." : "Anlass ist jetzt sichtbar.")} />
          </dd>
        </div>
        <div>
          <dt>Anmeldung</dt>
          <dd>
            <StateToggle on={!closed} editable={editable} label="Anmeldung"
              icon={closed ? <LockIcon /> : <LockOpenIcon />} text={closed ? "geschlossen" : "offen"}
              action={closed ? "Wieder öffnen" : "Jetzt schliessen"}
              onToggle={() => save({ signupsCloseAt: closed ? null : new Date().toISOString() }, closed ? "Anmeldung wieder offen." : "Anmeldung geschlossen.")} />
          </dd>
        </div>
      </dl>
      <p className="hint">Wer auf der Reserve steht, rückt nur nach, solange die Anmeldung offen ist und die Schicht mehr als 24 Stunden entfernt liegt.</p>
      <StatusMessage status={status} />
      {days.length > 0 && (
        <ul className="fill-list">
          {days.filter((d) => d.shifts.length > 0).map((d) => {
            const f = dayFill(event.mode, d);
            const max = Math.max(f.max, 1);
            return (
              <li key={d.id}>
                <span className="fill-list__day">{dayLabel(d.day)}</span>
                <span>
                  {f.taken} von {f.max}{event.mode === "direct" && f.min < f.max ? ` (Minimum ${f.min})` : ""}{d.waitlist ? `, ${d.waitlist} auf Reserve` : ""}
                  {" "}<span className="sr-only">{f.taken >= f.min ? "Minimum erreicht" : "unter dem Minimum"}</span>
                  <span aria-hidden="true">{f.taken >= f.min ? " ✓" : " !"}</span>
                </span>
                <span className="fill-bar" aria-hidden="true">
                  <span className={f.taken >= f.min ? "fill-bar__value fill-bar__value--ok" : "fill-bar__value"} style={{ width: `${Math.min(100, (100 * f.taken) / max)}%` }} />
                  {f.min > 0 && f.min < f.max && <span className="fill-bar__min" style={{ left: `${(100 * f.min) / max}%` }} />}
                </span>
                {event.mode === "collect" && (
                  <button type="button" className="tcw-btn" onClick={() => onOpenPlanner(d.id)}>Zum Schichtplaner</button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <h4>Nächste Schritte</h4>
      {steps.length === 0
        ? <p>Nichts offen.{event.visible ? "" : " Sobald alles stimmt: sichtbar schalten."}</p>
        : (
          <ul className="next-steps">
            {steps.map((step) => (
              <li key={step.text}>
                <span>{step.text}</span>
                {editable && <button type="button" className="tcw-btn" onClick={() => go(step.tab, step.place, step.review)}>{step.action}</button>}
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}

/** "Neuer Anlass" in two steps: start empty or from an earlier event, then the details or the copy's name. */
function NewEvent({ season, onCreated, onCancel }: Readonly<{ season: number; onCreated: (id: number, message: string, tab?: Tab) => void; onCancel: () => void }>): JSX.Element {
  const [source, setSource] = useState<"blank" | "copy" | null>(null);
  const earlier = useAsync(async () => {
    const seasons = await helferApi.seasons();
    const lists = await Promise.all(seasons.map((s) => helferApi.events(s.year)));
    return lists.flat().sort((a, b) => b.season - a.season || a.name.localeCompare(b.name, "de"));
  });
  const [from, setFrom] = useState("");
  const [name, setName] = useState("");
  const { status, busy, run } = useMutation();
  const list = earlier.data ?? [];
  // Each step replaces the buttons that had the focus: move it to the step's first control.
  const box = useRef<HTMLDivElement>(null);
  const step = (next: "blank" | "copy" | null): void => {
    setSource(next);
    setTimeout(() => box.current?.querySelector<HTMLElement>("button:not(:disabled), select, input")?.focus());
  };
  const pick = (id: string): void => { setFrom(id); setName(list.find((x) => String(x.id) === id)?.name ?? ""); };
  const copy = (x: FormEvent): void => {
    x.preventDefault();
    if (busy || from === "") return;
    void run(async () => {
      const { id } = await helferApi.copyEvent(Number(from), season, name);
      onCreated(id, "Übernommen, ohne Anmeldungen und verborgen. Unter „Schichten“ Tage und Maxima prüfen, dann hier „Sichtbar schalten“.", "overview");
    }, "Übernommen.");
  };
  return (
    <div className="new-event" ref={box}>
      <p className="hint">Schritt {source ? 2 : 1} von 2</p>
      {earlier.error && <div className="msg msg--err" role="alert">Frühere Anlässe konnten nicht geladen werden: {earlier.error}</div>}
      {source === null && (
        <div className="choice-cards">
          <button type="button" className="choice-card" onClick={() => step("copy")} disabled={list.length === 0}>
            <strong>Von einem früheren Anlass übernehmen</strong>
            <span>Tage, Schichten und Zeitfenster kommen mit. Jeder Tag rückt ins gewählte Jahr, auf den gleichen Wochentag.</span>
          </button>
          <button type="button" className="choice-card" onClick={() => step("blank")}>
            <strong>Leer beginnen</strong>
            <span>Name, Punkte und Art der Anmeldung selbst festlegen, danach die Tage und Schichten.</span>
          </button>
        </div>
      )}
      {source === "copy" && (
        <form className="event-form" onSubmit={copy}>
          <label><span>Vorlage</span>
            <select required value={from} onChange={(x) => pick(x.target.value)}>
              <option value="">Anlass wählen …</option>
              {list.map((e) => <option key={e.id} value={e.id}>{e.season} · {e.name}</option>)}
            </select>
          </label>
          <label><span>Name in {season}</span><input required maxLength={120} value={name} onChange={(x) => setName(x.target.value)} /></label>
          <p className="hint event-form__wide">Anmeldungen kommen nicht mit. Der neue Anlass ist verborgen, und die Anmeldung ist offen.</p>
          <div className="toolbar event-form__wide">
            <button type="submit" className="tcw-btn tcw-btn--primary">Übernehmen</button>
            <button type="button" className="tcw-btn" onClick={() => step(null)}>Zurück</button>
          </div>
          <StatusMessage status={status} />
        </form>
      )}
      {source === "blank" && (
        <>
          <EventForm initial={blank(season)} locked={false} onSaved={(id) => onCreated(id, "Anlass angelegt. Jetzt den ersten Tag anlegen.")} />
          <button type="button" className="tcw-btn" onClick={() => step(null)}>Zurück</button>
        </>
      )}
      {source === null && <button type="button" className="tcw-btn" onClick={onCancel}>Abbrechen</button>}
    </div>
  );
}

const TABS: Array<[Tab, string]> = [["overview", "Übersicht"], ["details", "Angaben"], ["days", "Schichten"], ["people", "Helfer"]];

function EventDetail({ event, editable, startTab, onChanged, onDeleted, onOpenPlanner }: Readonly<{
  event: AdminEvent; editable: boolean; startTab: Tab; onChanged: () => void; onDeleted: () => void; onOpenPlanner: (dayId: number) => void;
}>): JSX.Element {
  const { id, registrations, days, ...rest } = event;
  const [tab, setTab] = useState<Tab>(startTab);
  /** "Helfer eintragen" is closed by default (the tab starts with the list); a value opens it, "" without a preset place. */
  const [adding, setAdding] = useState<string | null>(null);
  const [review, setReview] = useState<{ dayId: number } | undefined>();
  const live = days.reduce((n, d) => n + d.taken + d.waitlist, 0);
  const [newDay, setNewDay] = useState("");
  const [notice, setNotice] = useState("");
  const { status, busy, run } = useMutation(onChanged);
  const dayDeleted = (message: string): void => { setNotice(message); setTimeout(() => document.getElementById("helfer-days")?.focus()); };
  const addDay = (x: FormEvent): void => {
    x.preventDefault();
    if (busy) return;
    void run(async () => { await helferApi.saveDay({ eventId: id, day: newDay, need: null }); setNewDay(""); }, "Tag angelegt.");
  };
  // Panels stay mounted (hidden), so a half-typed shift survives a tab change.
  return (
    <div>
      <nav className="toolbar event-tabs" aria-label="Anlass">
        {TABS.map(([key, label]) => (
          <button key={key} type="button" className="tcw-btn" aria-pressed={tab === key} onClick={() => setTab(key)}>
            {label}{key === "people" && live > 0 ? ` (${live})` : ""}
          </button>
        ))}
      </nav>
      <div id="event-panel-overview" tabIndex={-1} hidden={tab !== "overview"}>
        <EventOverview event={event} editable={editable} onChanged={onChanged} onOpenPlanner={onOpenPlanner}
          go={(t, place, dayId) => {
            setTab(t);
            if (place !== undefined) setAdding(place);
            if (dayId !== undefined) setReview({ dayId });
            setTimeout(() => document.getElementById(`event-panel-${t}`)?.focus());
          }} />
      </div>
      <div id="event-panel-details" tabIndex={-1} hidden={tab !== "details"}>
        {editable
          ? <EventForm key={id} initial={{ id, ...rest }} locked={registrations > 0} onSaved={onChanged}
              onDeleted={registrations === 0 ? onDeleted : undefined} />
          : (
            <dl className="event-facts">
              <dt>Punkte</dt><dd>{event.points}</dd>
              {event.location && <><dt>Ort</dt><dd>{event.location}</dd></>}
              {event.description && <><dt>Beschreibung</dt><dd>{event.description}</dd></>}
              {event.link && <><dt>Link</dt><dd><a href={event.link} target="_blank" rel="noopener noreferrer">{event.link}</a></dd></>}
              <dt>Abmelden bis</dt><dd>{event.cancelCutoffHours} Stunden vorher</dd>
            </dl>
          )}
      </div>
      <div id="event-panel-days" tabIndex={-1} hidden={tab !== "days"}>
        <h4 id="helfer-days" tabIndex={-1}>Tage</h4>
        {notice && <output className="msg msg--ok">{notice}</output>}
        {days.map((d) => <DayCard key={d.id} event={event} day={d} open={days.length === 1} editable={editable} onChanged={onChanged} onDeleted={dayDeleted} />)}
        {editable && (
          <form className="toolbar" onSubmit={addDay}>
            <label>Neuer Tag <input type="date" required value={newDay} onChange={(x) => setNewDay(x.target.value)} /></label>
            <button type="submit" className="tcw-btn">Tag hinzufügen</button>
          </form>
        )}
        <StatusMessage status={status} />
      </div>
      <div id="event-panel-people" tabIndex={-1} hidden={tab !== "people"}>
        {editable && days.length > 0 && adding === null && (
          <div className="toolbar">
            <button type="button" className="tcw-btn" onClick={() => setAdding("")}>Helfer eintragen</button>
          </div>
        )}
        {editable && days.length > 0 && adding !== null && (
          <HelferAdd key={adding} onAdded={onChanged} season={event.season} initialPlace={adding || undefined}
            onClose={() => { setAdding(null); setTimeout(() => document.getElementById("event-panel-people")?.focus()); }}
            places={event.mode === "direct"
              ? days.flatMap((d) => d.shifts.map((s) => ({ value: `s${s.id}`, label: `${dayLabel(d.day)} · ${s.label} · ${s.starts}–${s.ends} (${shiftLoad(s)})` })))
              : days.map((d) => ({ value: `d${d.id}`, label: dayLabel(d.day) }))} />
        )}
        {registrations === 0 && <p className="hint">Noch keine Anmeldungen.</p>}
        {registrations > 0 && (
          <HelferRegistrations key={id} eventId={id} editable={editable} onChanged={onChanged} review={review}
            moveTargets={event.mode === "direct" ? days.flatMap((d) => d.shifts.map((s) => ({
              id: s.id, dayId: d.id, name: `${dayLabel(d.day)} ${s.label} ${s.starts}–${s.ends}`, load: shiftLoad(s), waitlist: s.waitlist,
            }))) : []}
            stamp={days.map((d) => `${d.taken}/${d.waitlist}`).join(",")} />
        )}
      </div>
    </div>
  );
}

export type EventPick = number | "new" | null;

/** "Sa 12.6.2027" or "Fr 11.6.2027 – So 13.6.2027"; "" without a day. */
const eventDates = (e: AdminEvent): string => {
  if (e.days.length === 0) return "";
  const first = dayLabel(e.days[0]!.day);
  return e.days.length === 1 ? first : `${first} – ${dayLabel(e.days.at(-1)!.day)}`;
};

/** `selected` lives in Helfer.tsx, so switching to the planner and back keeps the open event. */
export function HelferEvents({ season, picker, editable, selected, setSelected, onOpenPlanner }: Readonly<{
  season: number; picker: JSX.Element; editable: boolean; selected: EventPick; setSelected: (pick: EventPick) => void;
  onOpenPlanner: (dayId: number) => void;
}>): JSX.Element {
  const events = useAsync(() => helferApi.events(season));
  // Messages that outlive the form they came from (created, deleted).
  const [notice, setNotice] = useState("");
  // By first day; events without a day (drafts) last, by name.
  const list = [...(events.data ?? [])].sort((a, b) =>
    (a.days[0]?.day ?? "\uffff").localeCompare(b.days[0]?.day ?? "\uffff") || a.name.localeCompare(b.name, "de"));
  const current = typeof selected === "number" ? list.find((e) => e.id === selected) : undefined;
  const [startTab, setStartTab] = useState<Tab>("overview");
  const open = (id: number | "new", message = "", tab: Tab = "overview"): void => { setSelected(id); setNotice(message); setStartTab(tab); focusTitle(); };
  return (
    <section>
      <h2 id="helfer-events" tabIndex={-1}>Anlässe</h2>
      <div className="toolbar">
        {picker}
        {editable && <button type="button" className="tcw-btn tcw-btn--primary" onClick={() => open("new")}>Neuer Anlass</button>}
      </div>
      {events.error && <LoadError text={events.error} onRetry={events.reload} />}
      {notice && selected === null && <output className="msg msg--ok">{notice}</output>}
      <TableScroll label="Anlässe">
        <table className="grid">
          <thead><tr><th className="icon-col"><span className="sr-only">{editable ? "Bearbeiten" : "Ansehen"}</span></th><th>Anlass</th><th>Datum</th><th>Belegung</th><th>Sichtbar</th></tr></thead>
          <tbody>
            {list.map((e) => (
              <tr key={e.id} aria-current={e.id === selected ? "true" : undefined}>
                {/* First, so it is on screen on a phone too; the name says what it opens. */}
                <td>
                  <button type="button" className="tcw-btn icon-btn" aria-label={`${editable ? "Bearbeiten" : "Ansehen"}: ${e.name}`}
                    title={editable ? "Bearbeiten" : "Ansehen"} onClick={() => open(e.id)}>
                    {editable ? <PencilIcon /> : <EyeIcon />}
                  </button>
                </td>
                <td>
                  <button type="button" className="link-btn" aria-label={`${editable ? "Bearbeiten" : "Ansehen"}: ${e.name}`} onClick={() => open(e.id)}>{e.name}</button>
                </td>
                <td>{eventDates(e) || <span className="hint">ohne Datum</span>}</td>
                <td className="num">{eventCounts(e)}</td>
                <td className={e.visible ? "list-state list-state--on" : "list-state"} title={e.visible ? "sichtbar" : "verborgen"}>
                  {e.visible ? <EyeIcon /> : <EyeOffIcon />}<span className="sr-only">{e.visible ? "sichtbar" : "verborgen"}</span>
                </td>
              </tr>
            ))}
            {list.length === 0 && !events.loading && <tr><td colSpan={5} className="hint">Keine Anlässe in dieser Saison.</td></tr>}
          </tbody>
        </table>
      </TableScroll>
      {selected !== null && (
        <h3 id={TITLE_ID} tabIndex={-1}>{selected === "new" ? "Neuer Anlass" : current?.name}</h3>
      )}
      {notice && selected !== null && <output className="msg msg--ok">{notice}</output>}
      {selected === "new" && (
        <NewEvent season={season} onCreated={(id, message, tab = "days") => { open(id, message, tab); events.reload(); }} onCancel={() => { setSelected(null); setTimeout(() => document.getElementById("helfer-events")?.focus()); }} />
      )}
      {current && (
        <EventDetail key={current.id} event={current} editable={editable} startTab={startTab} onOpenPlanner={onOpenPlanner} onChanged={() => { setNotice(""); events.reload(); }}
          onDeleted={() => {
            setSelected(null); setNotice(`Anlass „${current.name}“ gelöscht.`); events.reload();
            setTimeout(() => document.getElementById("helfer-events")?.focus());
          }} />
      )}
    </section>
  );
}

