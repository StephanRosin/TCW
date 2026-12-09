/** Saison-Auswahl für Anlässe und Schichtplaner: nur Saisons aus core.season, vorgewählt die aktuelle. */
import { useEffect, useRef, useState, type JSX } from "react";
import { helferApi } from "../api/helferClient.js";
import { useAsync } from "../useAsync.js";

export function useSeasonPicker(): { season: number | null; picker: JSX.Element; error: string | null; reload: () => void } {
  const seasons = useAsync(() => helferApi.seasons());
  const [chosen, setChosen] = useState<number | null>(null);
  const list = seasons.data ?? [];
  const season = chosen ?? list.find((s) => s.current)?.year ?? list[0]?.year ?? null;
  // A new season remounts the view and with it this select: give the focus back, so arrow keys keep working.
  const select = useRef<HTMLSelectElement>(null);
  useEffect(() => { if (chosen !== null) select.current?.focus(); }, [chosen]);
  const picker = (
    <label className="season-picker">
      <span>Saison</span>
      <select ref={select} value={season ?? ""} disabled={list.length === 0} onChange={(e) => setChosen(Number(e.target.value))}>
        {list.map((s) => <option key={s.year} value={s.year}>{s.year}</option>)}
      </select>
    </label>
  );
  return { season, picker, error: seasons.error, reload: seasons.reload };
}
