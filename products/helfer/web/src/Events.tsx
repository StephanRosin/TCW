import { useEffect, useRef, useState, type JSX, type ReactNode } from "react";
import type { MemberEvent, MemberShift, PersonChoice } from "./api.js";
import { useI18n } from "@tcw/tournament-ui";
import { useFormat } from "./format.js";
import { api } from "./api.js";
import { CollectSheet, DayStrip, dayState } from "./Collect.js";
import { SignUp } from "./SignUp.js";
import { EventIcon } from "./EventIcon.js";
import { Sheet, TagRow } from "./ui.js";

interface Props { events: MemberEvent[]; persons: PersonChoice[]; siteKey: string | null; reload: () => void }

/** Opens and closes by animating the grid row from 0 to its content height (rule 2). Always mounted, so
 *  closing animates too; `inert` keeps the hidden part out of tab order and screen readers. */
function Fold({ open, children }: Readonly<{ open: boolean; children: ReactNode }>): JSX.Element {
  return (
    <div className={`fold${open ? " is-open" : ""}`} inert={!open}>
      <div className="fold__inner">{children}</div>
    </div>
  );
}

type T = Pick<ReturnType<typeof useI18n>, "t" | "tp">;

function badge(event: MemberEvent, ownIds: Set<number>, { t, tp }: T): { text: string; kind: string } {
  if (event.mode === "collect") {
    const days = event.days.flatMap((d) => (d.collect ? [d.collect] : []));
    if (days.some((c) => c.mine.some((m) => ownIds.has(m.personId)))) return { text: t("badge.in"), kind: "own" };
    if (days.every((c) => !c.open)) return { text: t("badge.closed"), kind: "closed" };
    const missing = days.filter((c) => c.open && c.need !== null).reduce((n, c) => n + Math.max(0, c.need! - c.taken), 0);
    return missing > 0 ? { text: tp("badge.missing", missing), kind: "missing" } : { text: t("badge.reserveOpen"), kind: "full" };
  }
  const shifts = event.days.flatMap((d) => d.shifts);
  if (shifts.some((s) => s.mine.some((m) => ownIds.has(m.personId) && m.status === "registered"))) return { text: t("badge.in"), kind: "own" };
  if (shifts.some((s) => s.mine.some((m) => ownIds.has(m.personId)))) return { text: t("badge.reserve"), kind: "own" };
  const free = shifts.filter((s) => s.open).reduce((n, s) => n + Math.max(0, s.max - s.taken), 0);
  if (shifts.every((s) => !s.open)) return { text: t("badge.closed"), kind: "closed" };
  return free > 0 ? { text: tp("badge.free", free), kind: "free" } : { text: t("badge.full"), kind: "full" };
}

/** Like CollectSheet: every own entry shows, and the button stays until everyone this device knows is in. */
export function shiftAction(shift: Pick<MemberShift, "open" | "mine">, ownIds: ReadonlySet<number>): { mine: MemberShift["mine"]; signUp: boolean; closed: boolean } {
  const mine = shift.mine.filter((m) => ownIds.has(m.personId));
  const everyoneIn = mine.length > 0 && mine.length >= ownIds.size;
  return { mine, signUp: shift.open && !everyoneIn, closed: !shift.open && !everyoneIn };
}

/** Full, or others already wait: a new sign-up goes to the reserve. */
const isFull = (shift: Pick<MemberShift, "taken" | "max" | "waitlist">): boolean => shift.taken >= shift.max || shift.waitlist > 0;

/** "?anlass=<id>" from the club's start page: that event opens. Unknown or gone: the plain overview. */
export function linkedEvent(search: string, events: readonly Pick<MemberEvent, "id">[]): number | null {
  const id = Number(new URLSearchParams(search).get("anlass"));
  return events.some((e) => e.id === id) ? id : null;
}

export function Events({ events, persons, siteKey, reload }: Readonly<Props>): JSX.Element {
  const i18n = useI18n();
  const { t } = i18n;
  const f = useFormat();
  const dates = (event: MemberEvent): string => {
    const days = event.days.map((d) => d.day);
    return days.length === 1 ? f.dateText(days[0]!) : `${f.shortDate(days[0]!)} – ${f.shortDate(days.at(-1)!)}`;
  };
  const [open, setOpen] = useState<number | null>(null);
  const [signing, setSigning] = useState<{ event: MemberEvent; day: string; shift: MemberShift } | null>(null);
  const [collecting, setCollecting] = useState<{ event: MemberEvent; dayId: number } | null>(null);
  const [pulse, setPulse] = useState<number | null>(null);
  const ownIds = new Set(persons.map((p) => p.id));
  const urgent = events.filter((e) => e.urgent);
  const later = events.filter((e) => !e.urgent);
  // Named when the device knows several persons ("Lea: auf Reserve"), else "Du bist dabei".
  const ownLabel = (m: MemberShift["mine"][number]): string => {
    const waitlisted = m.status === "waitlisted";
    if (persons.length <= 1) return waitlisted ? t("badge.youReserve") : t("badge.in");
    return `${persons.find((p) => p.id === m.personId)?.label ?? ""}: ${t(waitlisted ? "collect.status.waitlisted" : "collect.status.registered")}`;
  };
  const cardRefs = useRef<Map<number, HTMLLIElement>>(new Map());
  // Only the first list: a later reload must not reopen the event.
  const linkHandled = useRef(false);
  useEffect(() => {
    if (linkHandled.current) return;
    linkHandled.current = true;
    if (!location.search.includes("anlass=")) return;
    const id = linkedEvent(location.search, events);
    history.replaceState(null, "", location.pathname + location.hash);
    if (id === null) return;
    setOpen(id);
    requestAnimationFrame(() => cardRefs.current.get(id)?.scrollIntoView({ block: "center" }));
  }, [events]);
  const toggle = (id: number): void => {
    setOpen((prev) => {
      const next = prev === id ? null : id;
      if (next !== null) {
        requestAnimationFrame(() => {
          const cardEl = cardRefs.current.get(next);
          const target = cardEl?.querySelector<HTMLElement>(".event__body button, .event__body a") ?? cardEl;
          if (!target) return;
          const rect = target.getBoundingClientRect();
          if (rect.bottom > window.innerHeight || rect.top < 0) {
            const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
            target.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
          }
        });
      }
      return next;
    });
  };

  const card = (event: MemberEvent, i: number, compact: boolean): JSX.Element => {
    const b = badge(event, ownIds, i18n);
    const expanded = open === event.id;
    const shifts = event.mode === "direct" ? event.days.flatMap((d) => d.shifts) : [];
    const preview = shifts.length === 1 ? shifts[0] : undefined;
    const first = event.days[0]!.day;
    const last = event.days.at(-1)!.day;
    const tile = f.tile(first, last);
    return (
      <li key={event.id} ref={(el) => { if (el) cardRefs.current.set(event.id, el); else cardRefs.current.delete(event.id); }}
        className={`event${expanded ? " is-open" : ""}${pulse === event.id ? " confirmed" : ""}`}
        style={{ ["--i" as string]: i }}>
        <button type="button" className="event__head" aria-expanded={expanded} onClick={() => toggle(event.id)}>
          <span className="event__date" aria-hidden="true">
            <span className="event__days num">{tile.days}</span>
            <span className="event__month">{tile.month}</span>
          </span>
          <span className="event__name" lang="de">{event.name}</span>
          {/* The tile is decoration; the full date is read out here. */}
          <span className="event__meta"><span className="sr">{dates(event)}, </span>{f.weekdays(first, last)} · {f.pointsLabel(event.points)}</span>
          <span className={`badge badge--${b.kind}`}>{b.text}</span>
          <EventIcon name={event.name} />
          <svg className="event__chevron" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        {/* Only for a single shift: the badge counts all shifts, one shift's row would contradict it. */}
        {!compact && preview && <Fold open={!expanded}><TagRow shift={preview} ownIds={ownIds} /></Fold>}
        <Fold open={expanded}>
          <div className="event__body">
            {event.link && (
              <a className="event__link" href={event.link} target="_blank" rel="noopener noreferrer">
                {t("event.more")}<span aria-hidden="true"> ↗</span><span className="sr">{` (${t("link.newWindow")})`}</span>
              </a>
            )}
            {event.mode === "collect" && (
              <ul className="cdays">
                {event.days.map((day) => day.collect && (
                  <li key={day.id}>
                    <button type="button" className="cday" onClick={() => setCollecting({ event, dayId: day.id })}>
                      <span className="cday__date">{f.dateText(day.day)}</span>
                      <DayStrip c={day.collect} ownIds={ownIds} />
                      <span className="cday__state">{dayState(day.collect, i18n)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {event.mode === "direct" && event.days.map((day) => (
              <section key={day.id} className="day">
                <h3>{f.dateText(day.day)}</h3>
                {day.shifts.map((shift) => {
                  const { mine, signUp, closed } = shiftAction(shift, ownIds);
                  const full = isFull(shift);
                  const signUpLabel = full ? t("shift.toReserve") : (mine.length > 0 && persons.length > 1 ? t("signup.addAnother") : t("signup.submit"));
                  return (
                    <div key={shift.id} className="shift">
                      <div className="shift__what"><strong>{shift.label}</strong> <span className="num">{f.time(shift.starts, shift.ends)}</span></div>
                      <TagRow shift={shift} ownIds={ownIds} explainMin />
                      <div className="shift__action">
                        {mine.map((m) => <span key={m.personId} className="badge badge--own">{ownLabel(m)}</span>)}
                        {signUp && (
                          <button type="button" className="tcw-btn tcw-btn--primary" onClick={() => setSigning({ event, day: day.day, shift })}>
                            {signUpLabel}
                          </button>
                        )}
                        {closed && <span className="badge badge--closed">{t("shift.closed")}</span>}
                      </div>
                    </div>
                  );
                })}
              </section>
            ))}
          </div>
        </Fold>
      </li>
    );
  };

  return (
    <>
      {events.length === 0 && <p className="empty glass">{t("events.none")}</p>}
      {urgent.length > 0 && (
        <section>
          <h2 className="section-title">{t("events.urgent")}</h2>
          <ul className="events is-entering">{urgent.map((e, i) => card(e, i, false))}</ul>
        </section>
      )}
      {later.length > 0 && (
        <section>
          {urgent.length > 0 && <h2 className="section-title">{t("events.later")}</h2>}
          <ul className="events">{later.map((e, i) => card(e, i, true))}</ul>
        </section>
      )}
      {/* The "who" step offers only persons not yet on the shift: the server refuses a second entry. */}
      {signing && (
        <Sheet title={t("signup.title")} onClose={() => { setSigning(null); reload(); }}>
          <SignUp
            summary={<><strong>{signing.event.name}</strong><br />{f.dateText(signing.day)} · {signing.shift.label}, {f.time(signing.shift.starts, signing.shift.ends)}</>}
            notice={isFull(signing.shift) ? t("signup.fullNotice") : undefined}
            submitLabel={isFull(signing.shift) ? t("shift.toReserve") : undefined}
            devicePersons={persons.filter((p) => !signing.shift.mine.some((m) => m.personId === p.id))}
            alreadyInIds={new Set(signing.shift.mine.filter((m) => ownIds.has(m.personId)).map((m) => m.personId))}
            siteKey={siteKey}
            submitMember={async (body, personLabel) => {
              const r = await api.signup({ ...body, shiftId: signing.shift.id });
              return { title: r.status === "waitlisted" ? "signup.doneReserve" : "signup.doneIn", lines: [], verifyMail: r.verifyMail, personLabel };
            }}
            submitGuest={(body) => api.guest({ ...body, shiftId: signing.shift.id })}
            onDone={(ok) => {
              const id = signing.event.id;
              setSigning(null);
              if (ok) setPulse(id);
              reload();
            }} />
        </Sheet>
      )}
      {collecting && (
        <Sheet title={collecting.event.name} onClose={() => { setCollecting(null); reload(); }}>
          <CollectSheet event={collecting.event} startDay={collecting.dayId} persons={persons} siteKey={siteKey}
            onDone={(ok) => { const id = collecting.event.id; setCollecting(null); if (ok) { setPulse(id); } reload(); }} />
        </Sheet>
      )}
    </>
  );
}
