import type { JSX } from "react";

/** Event kinds with their own symbol; chosen from the event name, because events keep their names year after year. */
export type EventKind = "nextgen" | "waidcup" | "green" | "opening" | "closing" | "fest" | "trophy" | "ball";

const KINDS: Array<[RegExp, EventKind]> = [
  [/next[\s-]*gen/i, "nextgen"],
  [/waidcup/i, "waidcup"],
  [/green[\s-]*day|arbeitstag/i, "green"],
  [/opening|er(?:ö|oe)ffnung/i, "opening"],
  [/closing|saisonschluss|abschluss/i, "closing"],
  // "Fest" as its own word (Club-Fest, Sommerfest), not "winterfest" or "Befestigung".
  [/(?:^|[\s-])fest\b|sommerfest|clubfest|ap[ée]ro|party/i, "fest"],
  [/\bcm\b|meisterschaft|turnier/i, "trophy"],
];

export function eventKind(name: string): EventKind {
  return KINDS.find(([pattern]) => pattern.test(name))?.[1] ?? "ball";
}

// Line symbols on a 24 grid, drawn in currentColor.
// Waidcup and Next-Gen follow their banners: racket over the hedge, two rackets over the trees.
const LINES: Record<EventKind, JSX.Element> = {
  waidcup: <><ellipse cx="10" cy="8" rx="4" ry="5.2" transform="rotate(-30 10 8)" /><path d="M12.6 12.5l2.6 4.3" /><circle cx="18.5" cy="5" r="2" /><path d="M3 21l3-5 3 5 3-6 3 6 3-5 3 5" /></>,
  nextgen: <><ellipse cx="7" cy="7.5" rx="3.2" ry="4.8" transform="rotate(-25 7 7.5)" /><path d="M9 11.9l2.2 4.1" /><ellipse cx="17" cy="7.5" rx="3.2" ry="4.8" transform="rotate(25 17 7.5)" /><path d="M15 11.9l-2.2 4.1" /><circle cx="12" cy="2.8" r="1.2" /><path d="M2 21h20M3 21l2.5-6 2.5 6M16 21l2.5-6 2.5 6M9.5 21a2.5 2.5 0 0 1 5 0" /></>,
  opening: <><path d="M3 18h18" /><path d="M7 18a5 5 0 0 1 10 0" /><path d="M12 6v3M5.6 9.6l2.1 2.1M18.4 9.6l-2.1 2.1M2 14h2M20 14h2" /></>,
  closing: <><path d="M5 19c0-8 5-14 14-14 0 9-6 14-14 14Z" /><path d="M5 19l8-8" /></>,
  green: <><path d="M12 21v-9" /><path d="M12 12c0-4-3-6-7-6 0 4 3 6 7 6Z" /><path d="M12 14c0-4 3-7 7-7 0 4-3 7-7 7Z" /><path d="M7 21h10" /></>,
  fest: <><path d="M5 3h5l-.5 6a2 2 0 0 1-4 0Z" /><path d="M7.5 11v7M5 18h5" /><path d="M14 3h5l-.5 6a2 2 0 0 1-4 0Z" /><path d="M16.5 11v7M14 18h5" /></>,
  trophy: <><path d="M8 4h8v5a4 4 0 0 1-8 0Z" /><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4" /><path d="M12 13v4M9 20h6M10 17h4" /></>,
  ball: <><circle cx="12" cy="12" r="9" /><path d="M5.5 5.8a9 9 0 0 1 0 12.4M18.5 5.8a9 9 0 0 0 0 12.4" /></>,
};

export function EventIcon({ name }: Readonly<{ name: string }>): JSX.Element {
  const kind = eventKind(name);
  return (
    <span className={`event-icon event-icon--${kind}`} aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
        {LINES[kind]}
      </svg>
    </span>
  );
}
