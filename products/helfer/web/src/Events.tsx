import { useState, type JSX } from "react";
import type { MemberEvent, MemberShift, PersonChoice } from "./api.js";
import { dateText, pointsLabel, shortDate } from "./format.js";
import { SignUp } from "./SignUp.js";
import { Sheet, TagRow } from "./ui.js";

interface Props { events: MemberEvent[]; persons: PersonChoice[]; siteKey: string | null; reload: () => void }

/** Expand the same element (rule 2): View Transitions where available, instant otherwise. */
function transition(update: () => void): void {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => void };
  if (!doc.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) update();
  else doc.startViewTransition(update);
}

function badge(event: MemberEvent, ownIds: Set<number>): { text: string; kind: string } {
  const shifts = event.days.flatMap((d) => d.shifts);
  if (shifts.some((s) => s.mine.some((m) => ownIds.has(m.personId) && m.status === "registered"))) return { text: "Du bist dabei", kind: "own" };
  if (shifts.some((s) => s.mine.some((m) => ownIds.has(m.personId)))) return { text: "Reserve", kind: "own" };
  const free = shifts.filter((s) => s.open).reduce((n, s) => n + Math.max(0, s.max - s.taken), 0);
  if (shifts.every((s) => !s.open)) return { text: "Geschlossen", kind: "closed" };
  return free > 0 ? { text: `${free} frei`, kind: "free" } : { text: "Voll", kind: "full" };
}

function dates(event: MemberEvent): string {
  const days = event.days.map((d) => d.day);
  return days.length === 1 ? dateText(days[0]!) : `${shortDate(days[0]!)} – ${shortDate(days.at(-1)!)}`;
}

export function Events({ events, persons, siteKey, reload }: Readonly<Props>): JSX.Element {
  const [open, setOpen] = useState<number | null>(null);
  const [signing, setSigning] = useState<{ event: MemberEvent; day: string; shift: MemberShift } | null>(null);
  const [pulse, setPulse] = useState<number | null>(null);
  const ownIds = new Set(persons.map((p) => p.id));
  const urgent = events.filter((e) => e.urgent);
  const later = events.filter((e) => !e.urgent);
  const toggle = (id: number): void => transition(() => setOpen((o) => (o === id ? null : id)));

  const card = (event: MemberEvent, i: number, compact: boolean): JSX.Element => {
    const b = badge(event, ownIds);
    const expanded = open === event.id;
    return (
      <li key={event.id} className={`event${compact ? " event--compact" : ""}${expanded ? " is-open" : ""}${pulse === event.id ? " confirmed" : ""}`}
        style={{ ["--i" as string]: i, viewTransitionName: `event-${event.id}` }}>
        <button type="button" className="event__head" aria-expanded={expanded} onClick={() => toggle(event.id)}>
          <span className="event__name">{event.name}</span>
          <span className="event__meta">{dates(event)} · {pointsLabel(event.points)}</span>
          <span className={`badge badge--${b.kind}`}>{b.text}</span>
        </button>
        {!compact && !expanded && event.days[0]?.shifts[0] && <TagRow shift={event.days[0].shifts[0]} ownIds={ownIds} />}
        {expanded && (
          <div className="event__body">
            {event.mode === "collect" && <p className="hint">Für diesen Anlass meldest du bald pro Tag, wann du kannst. Die Anmeldung folgt.</p>}
            {event.mode === "direct" && event.days.map((day) => (
              <section key={day.id} className="day">
                <h3>{dateText(day.day)}</h3>
                {day.shifts.map((shift) => {
                  const mine = shift.mine.find((m) => ownIds.has(m.personId));
                  const full = shift.taken >= shift.max || shift.waitlist > 0;
                  let action: JSX.Element;
                  if (mine) action = <span className="badge badge--own">{mine.status === "waitlisted" ? "Du bist auf Reserve" : "Du bist dabei"}</span>;
                  else if (shift.open) {
                    action = (
                      <button type="button" className="tcw-btn tcw-btn--primary" onClick={() => setSigning({ event, day: day.day, shift })}>
                        {full ? "Auf die Reserve" : "Schild aufhängen"}
                      </button>
                    );
                  } else action = <span className="badge badge--closed">Anmeldung geschlossen</span>;
                  return (
                    <div key={shift.id} className="shift">
                      <div className="shift__what"><strong>{shift.label}</strong> <span className="num">{shift.starts}–{shift.ends}</span></div>
                      <TagRow shift={shift} ownIds={ownIds} />
                      {action}
                    </div>
                  );
                })}
              </section>
            ))}
          </div>
        )}
      </li>
    );
  };

  return (
    <>
      {events.length === 0 && <p className="empty">Zurzeit sind keine Einsätze ausgeschrieben.</p>}
      {urgent.length > 0 && (
        <section>
          <h2 className="section-title">Jetzt gebraucht</h2>
          <ul className="events is-entering">{urgent.map((e, i) => card(e, i, false))}</ul>
        </section>
      )}
      {later.length > 0 && (
        <section>
          <h2 className="section-title">Später in der Saison</h2>
          <ul className="events">{later.map((e, i) => card(e, i, true))}</ul>
        </section>
      )}
      {signing && (
        <Sheet title="Anmelden" onClose={() => { setSigning(null); reload(); }}>
          <SignUp event={signing.event} day={signing.day} shift={signing.shift} devicePersons={persons} siteKey={siteKey}
            onDone={() => { const id = signing.event.id; setSigning(null); setPulse(id); reload(); }} />
        </Sheet>
      )}
    </>
  );
}
