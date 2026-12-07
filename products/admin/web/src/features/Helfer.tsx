/** Modul Helfer: Anlässe verwalten und Schichtplaner, umschaltbar oben im Reiter. */
import { useState, type JSX } from "react";
import { HelferEvents } from "./HelferEvents.js";
import { HelferPlanner } from "./HelferPlanner.js";

export function Helfer({ editable }: Readonly<{ editable: boolean }>): JSX.Element {
  const [view, setView] = useState<"events" | "planner">("events");
  return (
    <div>
      <nav className="toolbar" aria-label="Helfer">
        <button type="button" className="tcw-btn" aria-pressed={view === "events"} onClick={() => setView("events")}>Anlässe</button>
        <button type="button" className="tcw-btn" aria-pressed={view === "planner"} onClick={() => setView("planner")}>Schichtplaner</button>
      </nav>
      {view === "events" ? <HelferEvents editable={editable} /> : <HelferPlanner editable={editable} />}
    </div>
  );
}
