/**
 * Time as two selects (hour, minute), always 24 h: <input type="time"> follows the device's locale and shows
 * AM/PM on English phones. Selects give the wheel on iPhones. Value "HH:MM" or "" (empty only when allowed).
 */
import type { JSX } from "react";

const HOURS = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0"));
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, "0"));

export function TimeField({ value, onChange, label, disabled = false }: Readonly<{
  value: string; onChange: (value: string) => void; label: string; disabled?: boolean;
}>): JSX.Element {
  const [h = "", m = ""] = value ? value.split(":") : [];
  // A stored odd minute (e.g. 07) stays selectable instead of jumping to a 5-minute step.
  const minutes = m && !MINUTES.includes(m) ? [...MINUTES, m].sort((a, b) => a.localeCompare(b)) : MINUTES;
  return (
    <span className="time-field">
      <select aria-label={`${label}, Stunde`} value={h} disabled={disabled} onChange={(e) => onChange(e.target.value ? `${e.target.value}:${m || "00"}` : "")}>
        <option value="">--</option>
        {HOURS.map((x) => <option key={x} value={x}>{x}</option>)}
      </select>
      <span aria-hidden="true">:</span>
      <select aria-label={`${label}, Minute`} value={m} disabled={disabled || !h} onChange={(e) => onChange(`${h}:${e.target.value}`)}>
        {!h && <option value="">--</option>}
        {minutes.map((x) => <option key={x} value={x}>{x}</option>)}
      </select>
    </span>
  );
}
