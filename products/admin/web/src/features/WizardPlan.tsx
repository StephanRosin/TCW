import { useState, type JSX } from "react";
import type { PlanDay, PlanShift, PlanSlot } from "@tcw/shared";
import { TimeField } from "../components/TimeField.js";
import { dayLabel, minimum, shift, stats, type EventPlan } from "./eventPlan.js";
import { Icon } from "./WizardIcon.js";

interface PlanProps {
  plan: EventPlan;
  copying: boolean;
  setCopying: (value: boolean) => void;
  setDays: (days: PlanDay[]) => void;
  start: string;
  end: string;
  setDates: (start: string, end: string) => void;
  apply: () => void;
  index: number;
  select: (i: number) => void;
  windows: boolean;
  setWindows: (value: boolean) => void;
}

function SlotRow({ slot, patch, remove }: Readonly<{
  slot: PlanSlot | PlanShift; patch: (fields: Partial<PlanShift>) => void; remove: () => void;
}>): JSX.Element {
  const fixed = "min" in slot;
  const label = fixed ? "Schicht" : "Zeitfenster";
  return (
    <div className={fixed ? "slot" : "slot window"}>
      <label className="field"><span>{label}</span>
        <input maxLength={60} value={slot.label} placeholder="Bezeichnung" onChange={(e) => patch({ label: e.target.value })} />
      </label>
      <div className="field"><span>Von</span>
        <TimeField label={`Beginn ${slot.label}`} value={slot.starts} onChange={(starts) => patch({ starts })} />
      </div>
      <div className="field"><span>Bis</span>
        <TimeField label={`Ende ${slot.label}`} value={slot.ends} onChange={(ends) => patch({ ends })} />
      </div>
      {fixed && <>
        <label className="field"><span>Min.</span>
          <input type="number" min={0} max={99} value={Number.isNaN(slot.min) ? "" : slot.min} onChange={(e) => patch({ min: e.target.valueAsNumber })} />
        </label>
        <label className="field"><span>Max.</span>
          <input type="number" min={1} max={99} disabled={!!slot.sourceShiftId} value={Number.isNaN(slot.max) ? "" : slot.max} onChange={(e) => patch({ max: e.target.valueAsNumber })} />
        </label>
      </>}
      <button type="button" className="icon" aria-label={`${label} ${slot.label} entfernen`} onClick={remove}><Icon name="bin" /></button>
    </div>
  );
}

function CopyDays({ days, source, onApply, onCancel }: Readonly<{
  days: PlanDay[]; source: PlanDay; onApply: (days: PlanDay[]) => void; onCancel: () => void;
}>): JSX.Element {
  const targets = days.filter((day) => day !== source);
  const [checked, setChecked] = useState(() => targets.map((d) => d.day));
  return (
    <div className="block">
      <h3>Plan vom {dayLabel(source.day)} kopieren</h3>
      <p>Die bisherige Planung der gewählten Tage wird ersetzt.</p>
      <div className="targets">
        {targets.map(({ day }) => (
          <label key={day} className="row"><input type="checkbox" checked={checked.includes(day)}
            onChange={(e) => setChecked(e.target.checked ? [...checked, day] : checked.filter((x) => x !== day))} />{dayLabel(day)}</label>
        ))}
      </div>
      <div className="row">
        <button type="button" className="outline" onClick={onCancel}>Abbrechen</button>
        <button type="button" className="primary" disabled={!checked.length} onClick={() =>
          onApply(days.map((d) => checked.includes(d.day) ? { ...source, day: d.day } : d))}>Kopieren</button>
      </div>
    </div>
  );
}

export function WizardPlan({ copying: copy, setCopying: setCopy, plan, setDays, start, end, setDates, apply, index, select, windows, setWindows }: Readonly<PlanProps>): JSX.Element {
  const { season, days } = plan;
  const day = days[index];
  const collect = plan.mode === "collect";
  const [copied, setCopied] = useState(false);
  const patchDay = (fields: Partial<PlanDay>): void => {
    setCopied(false);
    setDays(days.map((d, i) => i === index ? { ...d, ...fields } : d));
  };
  const bounds = { min: `${season}-01-01`, max: `${season}-12-31` };
  const slots = windows ? day?.windows : day?.shifts;
  const patchSlot = (i: number, fields?: Partial<PlanShift>): void => {
    if (!day) return;
    function update<T extends PlanSlot>(list: T[]): T[] {
      return fields ? list.map((s, j) => j === i ? { ...s, ...fields } : s) : list.filter((_, j) => j !== i);
    }
    patchDay(windows ? { windows: update(day.windows) } : { shifts: update(day.shifts) });
  };
  if (copy && day) return <CopyDays days={days} source={day} onCancel={() => setCopy(false)}
    onApply={(next) => { setDays(next); setCopy(false); setCopied(true); }} />;
  return (
    <>
      <div className="row spread"><h2>Einsatzplan</h2><span className="plan-count">{stats(days).join(" · ")}</span></div>
      <div className="dates">
        <label className="field">Erster Tag<input type="date" {...bounds} value={start} onChange={(e) => {
          const v = e.target.value;
          setDates(v, !end || start === end || v > end ? v : end);
        }} /></label>
        <label className="field">Letzter Tag<input type="date" {...bounds} value={end} onChange={(e) => setDates(start, e.target.value)} /></label>
        <button type="button" className="outline" onClick={apply}><Icon name="calendar" />{day ? "Daten ändern" : "Tage anlegen"}</button>
      </div>
      {!day ? <p className="note">Für einen einzelnen Tag reicht das erste Datum.</p> : <>
        {days.length > 3 && <select className="choose-day" aria-label="Einsatztag" value={index}
          onChange={(e) => { select(Number(e.target.value)); setCopied(false); }}>
          {days.map((d, i) => <option key={d.day} value={i}>{dayLabel(d.day)}</option>)}
        </select>}
        <div className="days">
          {days.map((d, i) => <button type="button" aria-pressed={i === index} key={d.day}
            onClick={() => { select(i); setCopied(false); }}>{dayLabel(d.day, true)}</button>)}
        </div>
        <div className="row spread wrap">
          <b>{dayLabel(day.day)}</b>
          {days.length > 1 && <button type="button" className="small outline" onClick={() => setCopy(true)}>
            <Icon name="copy" />Auf andere Tage kopieren</button>}
        </div>
        {copied && <small role="status">Tagesplan übernommen.</small>}
        {collect && <label className="field need">Helferbedarf
          <input type="number" min={0} max={999} placeholder={String(minimum(day))} value={day.need ?? ""}
            onChange={(e) => patchDay({ need: e.target.value === "" ? null : e.target.valueAsNumber })} />
          <small>Leer = Summe der Minima</small>
        </label>}
        <div className="block">
          <div className="row spread wrap">
            {collect ? <div className="row segments">
              <button type="button" className="small" aria-pressed={!windows} onClick={() => setWindows(false)}>Schichten · {day.shifts.length}</button>
              <button type="button" className="small" aria-pressed={windows} onClick={() => setWindows(true)}>Zeitfenster · {day.windows.length}</button>
            </div> : <h3>Schichten</h3>}
            <button type="button" className="small outline" onClick={() => patchDay(windows
              ? { windows: [...day.windows, { label: "", starts: "09:00", ends: "13:00" }] }
              : { shifts: [...day.shifts, { ...shift(), label: "" }] })}>
              <Icon name="plus" />{windows ? "Zeitfenster" : "Schicht"}
            </button>
          </div>
          {windows && <small>Helfer melden den ganzen Tag oder einzelne Zeitfenster.</small>}
          {slots?.map((slot, i) => <SlotRow key={i} slot={slot} patch={(patch) => patchSlot(i, patch)} remove={() => patchSlot(i)} />)}
          {!windows && day.shifts.some((s) => s.sourceShiftId) && <small>Gesperrte Maxima ergeben sich aus dem Aufgabenbedarf der Vorlage.</small>}
        </div>
      </>}
    </>
  );
}
