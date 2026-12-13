/** Modul Helfer: Anlässe verwalten und Schichtplaner, umschaltbar oben im Reiter. */
import { useState, type JSX } from "react";
import { presenceLink } from "./HelferAttendance.js";
import { HelferEvents, type EventPick } from "./HelferEvents.js";
import { HelferPlanner } from "./HelferPlanner.js";
import { useSeasonPicker } from "./SeasonPicker.js";
import { LoadError } from "../components/Status.js";

export function Helfer({ editable }: Readonly<{ editable: boolean }>): JSX.Element {
  const [view, setView] = useState<"events" | "planner">("events");
  // One picker for both views, so switching keeps the season; a new season remounts the view (fresh data, nothing selected).
  const { season, picker, error, reload } = useSeasonPicker();
  // Open event and planner day live here, so switching views keeps them; they belong to one season.
  const [picks, setPicks] = useState<{ season: number | null; event: EventPick; day: number | null }>({ season: null, event: null, day: null });
  const mine = picks.season === season ? picks : { event: null, day: null };
  const pick = (patch: { event?: EventPick; day?: number | null }): void => setPicks({ event: mine.event, day: mine.day, ...patch, season });
  const openPlanner = (dayId: number | null): void => {
    pick({ day: dayId });
    setView("planner");
  };
  return (
    <div>
      <nav className="toolbar" aria-label="Helfer">
        <button type="button" className="tcw-btn" aria-pressed={view === "events"} onClick={() => setView("events")}>Anlässe</button>
        <button type="button" className="tcw-btn" aria-pressed={view === "planner"} onClick={() => setView("planner")}>Schichtplaner (Verfügbarkeiten)</button>
        {season && <a className="tcw-btn" href={presenceLink(season)}>Präsenzliste</a>}
      </nav>
      {error && <LoadError text={error} onRetry={reload} />}
      {season === null && !error && <p className="hint">Lädt …</p>}
      {season !== null && (view === "events"
        ? <HelferEvents key={season} season={season} picker={picker} editable={editable}
          selected={mine.event} setSelected={(event) => pick({ event })} onOpenPlanner={openPlanner} />
        : <HelferPlanner key={season} season={season} picker={picker} editable={editable}
          dayId={mine.day} setDayId={(day) => pick({ day })} />)}
    </div>
  );
}
