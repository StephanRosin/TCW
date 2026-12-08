/** Saison-Auswahl für Anlässe und Schichtplaner: nur Saisons aus core.season, vorgewählt die aktuelle. */
import { useState, type JSX } from "react";
import { helferApi } from "../api/helferClient.js";
import { useAsync } from "../useAsync.js";

export function useSeasonPicker(): { season: number | null; picker: JSX.Element; error: string | null } {
  const seasons = useAsync(() => helferApi.seasons());
  const [chosen, setChosen] = useState<number | null>(null);
  const list = seasons.data ?? [];
  const season = chosen ?? list.find((s) => s.current)?.year ?? list[0]?.year ?? null;
  const picker = (
    <label className="season-picker">
      <span>Saison</span>
      <select value={season ?? ""} disabled={list.length === 0} onChange={(e) => setChosen(Number(e.target.value))}>
        {list.map((s) => <option key={s.year} value={s.year}>{s.year}</option>)}
      </select>
    </label>
  );
  return { season, picker, error: seasons.error };
}
