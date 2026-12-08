import type { JSX } from "react";

/** Event kinds with their own symbol; chosen from the event name, because events keep their names year after year. */
export type EventKind = "waidcup" | "green" | "opening" | "closing" | "fest" | "trophy" | "ball";

const KINDS: Array<[RegExp, EventKind]> = [
  [/waidcup/i, "waidcup"],
  [/green\s*day|arbeitstag/i, "green"],
  [/opening|er(ö|oe)ffnung/i, "opening"],
  [/closing|saisonschluss|abschluss/i, "closing"],
  [/fest|ap(é|e)ro|party/i, "fest"],
  [/\bcm\b|meisterschaft|turnier/i, "trophy"],
];

export function eventKind(name: string): EventKind {
  return KINDS.find(([pattern]) => pattern.test(name))?.[1] ?? "ball";
}

// Line symbols on a 24 grid, drawn in currentColor.
const LINES: Record<Exclude<EventKind, "waidcup">, JSX.Element> = {
  opening: <><path d="M3 18h18" /><path d="M7 18a5 5 0 0 1 10 0" /><path d="M12 6v3M5.6 9.6l2.1 2.1M18.4 9.6l-2.1 2.1M2 14h2M20 14h2" /></>,
  closing: <><path d="M5 19c0-8 5-14 14-14 0 9-6 14-14 14Z" /><path d="M5 19l8-8" /></>,
  green: <><path d="M12 21v-9" /><path d="M12 12c0-4-3-6-7-6 0 4 3 6 7 6Z" /><path d="M12 14c0-4 3-7 7-7 0 4-3 7-7 7Z" /><path d="M7 21h10" /></>,
  fest: <><path d="M5 3h5l-.5 6a2 2 0 0 1-4 0Z" /><path d="M7.5 11v7M5 18h5" /><path d="M14 3h5l-.5 6a2 2 0 0 1-4 0Z" /><path d="M16.5 11v7M14 18h5" /></>,
  trophy: <><path d="M8 4h8v5a4 4 0 0 1-8 0Z" /><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4" /><path d="M12 13v4M9 20h6M10 17h4" /></>,
  ball: <><circle cx="12" cy="12" r="9" /><path d="M5.5 5.8a9 9 0 0 1 0 12.4M18.5 5.8a9 9 0 0 0 0 12.4" /></>,
};

/** The Waidcup banner in small: tree line over the clay courts. */
function WaidcupScene(): JSX.Element {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className="event-icon__scene">
      <rect width="48" height="48" fill="#cfe2ee" />
      <g fill="#2f5d34">
        <circle cx="4" cy="20" r="7" /><circle cx="14" cy="16" r="8" /><circle cx="25" cy="18" r="7" />
        <circle cx="35" cy="14" r="8" /><circle cx="46" cy="18" r="7" />
      </g>
      <rect y="20" width="48" height="6" fill="#3f7a3f" />
      <path d="M0 48h48L42 25H6Z" fill="#c0603c" />
      <path d="M9 28h30l4 17H5Z" fill="none" stroke="#fff" strokeWidth="1.2" />
      <path d="M24 28v17M7 35h34" stroke="#fff" strokeWidth="1.2" />
      <path d="M39 8v19" stroke="#7a8794" strokeWidth="1.2" />
    </svg>
  );
}

export function EventIcon({ name }: Readonly<{ name: string }>): JSX.Element {
  const kind = eventKind(name);
  return (
    <span className={`event-icon event-icon--${kind}`} aria-hidden="true">
      {kind === "waidcup" ? <WaidcupScene /> : (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          {LINES[kind]}
        </svg>
      )}
    </span>
  );
}
