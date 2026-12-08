/**
 * Helfer: Anlässe mit Tagen, Schichten und (bei Verfügbarkeiten) Zeitfenstern anlegen und ändern.
 * Was angemeldete Helfer schon wissen (Zeit, Datum, Modus), lehnt der Server ab; die Meldung steht
 * dann an der Zeile, die geändert werden sollte. Knöpfe bleiben während des Speicherns bedienbar
 * (ein deaktivierter Knopf verliert den Fokus); ein zweiter Klick wird ignoriert.
 */
import { useState, type FormEvent, type JSX, type KeyboardEvent } from "react";
import { helferApi, type AdminDay, type AdminEvent, type AdminShift, type AdminWindow, type EventInput } from "../api/helferClient.js";
import { StatusMessage } from "../components/Status.js";
import { HelferAdd } from "./HelferAdd.js";
import { HelferRegistrations } from "./HelferRegistrations.js";
import { useAsync } from "../useAsync.js";
import { useMutation } from "../useMutation.js";

const dayLabel = (iso: string): string =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("de-CH", { weekday: "short", day: "numeric", month: "numeric", year: "numeric", timeZone: "UTC" });

/** ISO instant ↔ value of <input type="datetime-local"> in the browser's zone. */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
const fromLocalInput = (value: string): string | null => (value ? new Date(value).toISOString() : null);
/** Number fields keep their text, so they can be emptied while typing; "" goes to the server as NaN and is refused there. */
const num = (text: string): number => (text.trim() === "" ? Number.NaN : Number(text));
const TITLE_ID = "helfer-event-title";
const focusTitle = (): void => { setTimeout(() => document.getElementById(TITLE_ID)?.focus()); };

type EventDraft = Omit<EventInput, "points" | "cancelCutoffHours"> & { points: string; cancelCutoffHours: string };
const toDraft = (e: EventInput): EventDraft => ({ ...e, points: String(e.points), cancelCutoffHours: String(e.cancelCutoffHours) });
const blank = (season: number): EventInput => ({
  season, name: "", description: "", location: "", points: 1, mode: "direct", visible: false, cancelCutoffHours: 48, signupsCloseAt: null,
});

function EventForm({ initial, locked, onSaved, onDeleted }: Readonly<{
  initial: EventInput; locked: boolean; onSaved: (id: number, created: boolean) => void; onDeleted?: () => void;
}>): JSX.Element {
  const [e, setE] = useState(() => toDraft(initial));
  const { status, busy, run } = useMutation();
  const set = <K extends keyof EventDraft>(key: K, value: EventDraft[K]): void => setE((x) => ({ ...x, [key]: value }));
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
  const closed = e.signupsCloseAt !== null && new Date(e.signupsCloseAt) <= new Date();
  return (
    <form className="event-form" onSubmit={submit}>
      <label>Name <input required maxLength={120} value={e.name} onChange={(x) => set("name", x.target.value)} /></label>
      <label>Ort <input maxLength={120} value={e.location} onChange={(x) => set("location", x.target.value)} /></label>
      <label className="event-form__wide">Beschreibung <textarea maxLength={2000} rows={3} value={e.description} onChange={(x) => set("description", x.target.value)} /></label>
      <label>Punkte <input type="number" min={0} max={20} step={0.5} value={e.points} onChange={(x) => set("points", x.target.value)} /></label>
      <label><span>Modus</span>
        <select value={e.mode} disabled={locked} onChange={(x) => set("mode", x.target.value as EventInput["mode"])}
          aria-describedby={locked ? "mode-locked" : undefined}>
          <option value="direct">Schichten direkt wählen</option>
          <option value="collect">Verfügbarkeit melden (Einteilung später)</option>
        </select>
      </label>
      {locked && <p id="mode-locked" className="hint event-form__wide">Der Modus ist fest, weil es schon Anmeldungen gibt.</p>}
      <label>Abmelden bis (Stunden vorher) <input type="number" min={0} max={720} value={e.cancelCutoffHours}
        onChange={(x) => set("cancelCutoffHours", x.target.value)} /></label>
      <label>Anmeldeschluss <input type="datetime-local" value={toLocalInput(e.signupsCloseAt)}
        onChange={(x) => set("signupsCloseAt", fromLocalInput(x.target.value))} /></label>
      <label className="choice"><input type="checkbox" checked={e.visible} onChange={(x) => set("visible", x.target.checked)} /> <span>Für Mitglieder sichtbar</span></label>
      <div className="toolbar event-form__wide">
        <button type="submit" className="tcw-btn tcw-btn--primary">{e.id ? "Speichern" : "Anlegen"}</button>
        {e.id && (closed
          ? <button type="button" className="tcw-btn" onClick={() => set("signupsCloseAt", null)}>Anmeldung wieder öffnen</button>
          : <button type="button" className="tcw-btn" onClick={() => set("signupsCloseAt", new Date().toISOString())}>Anmeldung jetzt schliessen</button>)}
        {e.id && onDeleted && <button type="button" className="tcw-btn" onClick={remove}>Anlass löschen</button>}
      </div>
      {e.id && (
        <p className="hint event-form__wide">
          Schliessen und Öffnen wirken erst mit „Speichern“. Wer auf der Reserve steht, rückt nur nach, solange die Anmeldung offen ist und
          die Schicht mehr als 24 Stunden entfernt liegt.
        </p>
      )}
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
    if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") { e.preventDefault(); save(); }
  };
  const occupied = shift ? shiftLoad(shift) : `${(slot as AdminWindow | null)?.used ?? 0} gemeldet`;
  return (
    <>
      <tr onKeyDown={editable ? onKey : undefined}>
        <td><input aria-label={`Bezeichnung ${name}`} maxLength={60} value={d.label} disabled={!editable} onChange={(x) => set("label", x.target.value)} /></td>
        <td><input aria-label={`Beginn ${name}`} type="time" value={d.starts} disabled={!editable} onChange={(x) => set("starts", x.target.value)} /></td>
        <td><input aria-label={`Ende ${name}`} type="time" value={d.ends} disabled={!editable} onChange={(x) => set("ends", x.target.value)} /></td>
        {kind === "shift" && <td><input aria-label={`Minimum ${name}`} type="number" min={0} max={99} value={d.min} disabled={!editable} onChange={(x) => set("min", x.target.value)} /></td>}
        {kind === "shift" && (
          <td><input aria-label={`Maximum ${name}`} type="number" min={1} max={99} value={d.max} disabled={!editable || shift?.hasNeeds}
            title={shift?.hasNeeds ? "Ergibt sich aus dem Bedarf pro Aufgabe (Schichtplaner)" : undefined} onChange={(x) => set("max", x.target.value)} /></td>
        )}
        <td className="num">{slot ? occupied : ""}</td>
        {editable && (
          <td className="toolbar">
            <button type="button" className="tcw-btn" aria-label={`${slot ? "Speichern" : "Hinzufügen"}: ${name}`} aria-disabled={!ready} onClick={save}>{slot ? "Speichern" : "Hinzufügen"}</button>
            {slot && <button type="button" className="tcw-btn" aria-label={`Löschen: ${name}`} onClick={remove}>Löschen</button>}
          </td>
        )}
      </tr>
      {status && <tr><td colSpan={kind === "shift" ? 7 : 5}><StatusMessage status={status} /></td></tr>}
    </>
  );
}

function DayCard({ event, day, editable, onChanged, onDeleted }: Readonly<{
  event: AdminEvent; day: AdminDay; editable: boolean; onChanged: () => void; onDeleted: (message: string) => void;
}>): JSX.Element {
  const [date, setDate] = useState(day.day);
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
    <div className="table-scroll">
      <table className="grid">
        <thead>
          <tr>
            <th>{kind === "shift" ? "Schicht" : "Zeitfenster"}</th><th>Beginn</th><th>Ende</th>
            {kind === "shift" && <><th>Min.</th><th>Max.</th></>}
            <th>{kind === "shift" ? "Belegt" : "Gemeldet"}</th>{editable && <th />}
          </tr>
        </thead>
        <tbody>
          {list.map((s) => <SlotRow key={s.id} slot={s} kind={kind} dayId={day.id} editable={editable} onChanged={onChanged} onDeleted={rowDeleted} />)}
          {editable && <SlotRow slot={null} kind={kind} dayId={day.id} editable onChanged={onChanged} onDeleted={rowDeleted} />}
        </tbody>
      </table>
    </div>
  );
  return (
    <section className="day-card" aria-label={label}>
      <div className="toolbar">
        <h4 id={headingId} tabIndex={-1}>{label}</h4>
        <span className="hint">{day.taken} eingetragen{day.waitlist ? `, ${day.waitlist} auf Reserve` : ""}</span>
      </div>
      {editable && (
        <div className="toolbar">
          <label>Datum <input type="date" value={date} onChange={(x) => setDate(x.target.value)} /></label>
          {collect && <label>Bedarf an diesem Tag <input type="number" min={0} max={999} value={need} placeholder="Summe der Minima" onChange={(x) => setNeed(x.target.value)} /></label>}
          <button type="button" className="tcw-btn" onClick={saveDay}>Tag speichern</button>
          <button type="button" className="tcw-btn" onClick={removeDay}>Tag löschen</button>
        </div>
      )}
      <StatusMessage status={status} />
      {notice && <output className="msg msg--ok">{notice}</output>}
      {collect && slots("window", day.windows)}
      {slots("shift", day.shifts)}
    </section>
  );
}

function EventDetail({ event, editable, onChanged, onDeleted }: Readonly<{ event: AdminEvent; editable: boolean; onChanged: () => void; onDeleted: () => void }>): JSX.Element {
  const [newDay, setNewDay] = useState("");
  const [notice, setNotice] = useState("");
  const { status, busy, run } = useMutation(onChanged);
  const dayDeleted = (message: string): void => { setNotice(message); setTimeout(() => document.getElementById("helfer-days")?.focus()); };
  const { id, registrations, days, ...rest } = event;
  const addDay = (x: FormEvent): void => {
    x.preventDefault();
    if (busy) return;
    void run(async () => { await helferApi.saveDay({ eventId: id, day: newDay, need: null }); setNewDay(""); }, "Tag angelegt.");
  };
  return (
    <div>
      {editable
        ? <EventForm key={id} initial={{ id, ...rest }} locked={registrations > 0} onSaved={onChanged} onDeleted={registrations === 0 ? onDeleted : undefined} />
        : <p>{event.points} Punkte · {event.visible ? "sichtbar" : "verborgen"}</p>}
      <h4 id="helfer-days" tabIndex={-1}>Tage</h4>
      {notice && <output className="msg msg--ok">{notice}</output>}
      {days.map((d) => <DayCard key={d.id} event={event} day={d} editable={editable} onChanged={onChanged} onDeleted={dayDeleted} />)}
      {editable && (
        <form className="toolbar" onSubmit={addDay}>
          <label>Neuer Tag <input type="date" required value={newDay} onChange={(x) => setNewDay(x.target.value)} /></label>
          <button type="submit" className="tcw-btn">Tag hinzufügen</button>
        </form>
      )}
      <StatusMessage status={status} />
      {editable && days.length > 0 && (
        <HelferAdd onAdded={onChanged} places={event.mode === "direct"
          ? days.flatMap((d) => d.shifts.map((s) => ({ value: `s${s.id}`, label: `${dayLabel(d.day)} ${s.label} ${s.starts}–${s.ends} (${shiftLoad(s)})` })))
          : days.map((d) => ({ value: `d${d.id}`, label: dayLabel(d.day) }))} />
      )}
      {registrations > 0 && (
        <HelferRegistrations key={id} eventId={id} editable={editable} onChanged={onChanged}
          moveTargets={event.mode === "direct" ? days.flatMap((d) => d.shifts.map((s) => ({
            id: s.id, dayId: d.id, label: `${dayLabel(d.day)} ${s.label} ${s.starts}–${s.ends} (${shiftLoad(s)})`,
          }))) : []}
          stamp={days.map((d) => `${d.taken}/${d.waitlist}`).join(",")} />
      )}
    </div>
  );
}

export function HelferEvents({ editable }: Readonly<{ editable: boolean }>): JSX.Element {
  const [season, setSeason] = useState(new Date().getFullYear());
  const [seasonText, setSeasonText] = useState(String(season));
  const events = useAsync(() => helferApi.events(season));
  const [selected, setSelected] = useState<number | "new" | null>(null);
  // Messages that outlive the form they came from (created, deleted).
  const [notice, setNotice] = useState("");
  const list = events.data ?? [];
  const current = typeof selected === "number" ? list.find((e) => e.id === selected) : undefined;
  const open = (id: number | "new", message = ""): void => { setSelected(id); setNotice(message); focusTitle(); };
  // On Enter or leaving the field, not per keystroke ("20" is no season).
  const changeSeason = (): void => {
    const value = Number(seasonText);
    if (!Number.isInteger(value) || value < 2000 || value > 2100 || value === season) return;
    setSeason(value);
    setSelected(null);
    setTimeout(events.reload);
  };
  return (
    <section>
      <h2 id="helfer-events" tabIndex={-1}>Anlässe</h2>
      <div className="toolbar">
        <label>Saison <input type="number" min={2000} max={2100} value={seasonText} onChange={(x) => setSeasonText(x.target.value)}
          onBlur={changeSeason} onKeyDown={(x) => { if (x.key === "Enter") changeSeason(); }} /></label>
        {editable && <button type="button" className="tcw-btn tcw-btn--primary" onClick={() => open("new")}>Neuer Anlass</button>}
      </div>
      {events.error && <div className="msg msg--err" role="alert">{events.error}</div>}
      {notice && selected === null && <output className="msg msg--ok">{notice}</output>}
      <div className="table-scroll">
        <table className="grid">
          <thead><tr><th>Anlass</th><th>Modus</th><th>Tage</th><th>Anmeldungen</th><th>Sichtbar</th><th /></tr></thead>
          <tbody>
            {list.map((e) => (
              <tr key={e.id} aria-current={e.id === selected ? "true" : undefined}>
                <td>{e.name}</td>
                <td>{e.mode === "collect" ? "Verfügbarkeit" : "direkt"}</td>
                <td className="num">{e.days.length}</td>
                <td className="num">{e.registrations}</td>
                <td>{e.visible ? "ja" : "nein"}</td>
                <td><button type="button" className="tcw-btn" aria-label={`${editable ? "Bearbeiten" : "Ansehen"}: ${e.name}`} onClick={() => open(e.id)}>{editable ? "Bearbeiten" : "Ansehen"}</button></td>
              </tr>
            ))}
            {list.length === 0 && !events.loading && <tr><td colSpan={6} className="hint">Keine Anlässe in dieser Saison.</td></tr>}
          </tbody>
        </table>
      </div>
      {selected !== null && (
        <h3 id={TITLE_ID} tabIndex={-1}>{selected === "new" ? "Neuer Anlass" : current?.name}</h3>
      )}
      {notice && selected !== null && <output className="msg msg--ok">{notice}</output>}
      {selected === "new" && (
        <EventForm initial={blank(season)} locked={false} onSaved={(id) => { open(id, "Anlass angelegt. Jetzt Tage und Schichten hinzufügen."); events.reload(); }} />
      )}
      {current && (
        <EventDetail event={current} editable={editable} onChanged={() => { setNotice(""); events.reload(); }}
          onDeleted={() => {
            setSelected(null); setNotice(`Anlass „${current.name}“ gelöscht.`); events.reload();
            setTimeout(() => document.getElementById("helfer-events")?.focus());
          }} />
      )}
    </section>
  );
}
