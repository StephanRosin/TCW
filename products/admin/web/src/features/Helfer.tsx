/** Modul Helfer: Anlässe verwalten und Schichtplaner, umschaltbar oben im Reiter. */
import { useState, type JSX } from "react";
import { HelferEvents } from "./HelferEvents.js";
import { HelferPlanner } from "./HelferPlanner.js";
import { useSeasonPicker } from "./SeasonPicker.js";

export function Helfer({ editable }: Readonly<{ editable: boolean }>): JSX.Element {
  const [view, setView] = useState<"events" | "planner">("events");
  // One picker for both views, so switching keeps the season; a new season remounts the view (fresh data, nothing selected).
  const { season, picker, error } = useSeasonPicker();
  return (
    <div>
      <nav className="toolbar" aria-label="Helfer">
        <button type="button" className="tcw-btn" aria-pressed={view === "events"} onClick={() => setView("events")}>Anlässe</button>
        <button type="button" className="tcw-btn" aria-pressed={view === "planner"} onClick={() => setView("planner")}>Schichtplaner</button>
      </nav>
      {error && <div className="msg msg--err" role="alert">{error}</div>}
      {season === null && !error && <p className="hint">Lädt …</p>}
      {season !== null && (view === "events"
        ? <HelferEvents key={season} season={season} picker={picker} editable={editable} />
        : <HelferPlanner key={season} season={season} picker={picker} editable={editable} />)}
    </div>
  );
}
