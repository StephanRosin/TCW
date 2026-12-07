import { useState, type JSX } from "react";
import { api, type DayReport, type MemberCollectDay, type MemberEvent, type PersonChoice } from "./api.js";
import { dateText, shortDate } from "./format.js";
import { SignUp, type Done, type MemberBody } from "./SignUp.js";
import { TagRow } from "./ui.js";

type Day = MemberEvent["days"][number] & { collect: MemberCollectDay };

/** The day as a tag strip: registered against the need (no need yet: only the registered). */
export function DayStrip({ c, ownIds }: Readonly<{ c: MemberCollectDay; ownIds: Set<number> }>): JSX.Element {
  const need = c.need ?? c.taken;
  // No need yet: the day takes everyone, so not "voll".
  const parts = [`${c.taken} gemeldet`, "Bedarf folgt"];
  if (c.waitlist > 0) parts.push(`${c.waitlist} auf Reserve`);
  const label = c.need === null ? parts.join(", ") : undefined;
  return <TagRow shift={{ taken: c.taken, max: need, min: need, waitlist: c.waitlist, mine: c.mine }} ownIds={ownIds} label={label} />;
}

export function dayState(c: MemberCollectDay): string {
  if (c.need === null) return "Bedarf folgt";
  const missing = c.need - c.taken;
  return missing > 0 ? `${missing} fehlen` : "genug, Reserve offen";
}

const STATUS_TEXT: Record<string, string> = { registered: "eingetragen", waitlisted: "auf Reserve" };

function daysTitle(ok: number): string {
  if (ok === 0) return "Das hat nicht geklappt.";
  return ok === 1 ? "Du bist für einen Tag gemeldet." : `Du bist für ${ok} Tage gemeldet.`;
}

function submitText(n: number): string {
  if (n === 0) return "Tag wählen";
  return n === 1 ? "Für 1 Tag anmelden" : `Für ${n} Tage anmelden`;
}

interface Props { event: MemberEvent; startDay: number; persons: PersonChoice[]; siteKey: string | null; onDone: () => void }

/** Collect mode (Waidcup): per day "Wann kannst du?", several days, then one sign-up. Shifts come later by mail. */
export function CollectSheet({ event, startDay, persons, siteKey, onDone }: Readonly<Props>): JSX.Element {
  const ownIds = new Set(persons.map((p) => p.id));
  const days = event.days.filter((d): d is Day => d.collect !== undefined);
  const [active, setActive] = useState(startDay);
  const [picked, setPicked] = useState<Map<number, DayReport>>(new Map());
  const [signing, setSigning] = useState(false);
  const day = days.find((d) => d.id === active) ?? days[0]!;
  const c = day.collect;
  const report = picked.get(day.id);
  const mine = c.mine.filter((m) => ownIds.has(m.personId));
  const everyoneIn = mine.length > 0 && mine.length >= persons.length;

  const set = (next: DayReport | null): void => setPicked((old) => {
    const copy = new Map(old);
    if (next && (next.wholeDay || next.windowIds.length > 0)) copy.set(day.id, next); else copy.delete(day.id);
    return copy;
  });
  const toggleWindow = (id: number): void => {
    const ids = new Set(report?.wholeDay ? [] : report?.windowIds ?? []);
    if (ids.has(id)) ids.delete(id); else ids.add(id);
    set({ dayId: day.id, wholeDay: false, windowIds: [...ids] });
  };
  const chosen = days.filter((d) => picked.has(d.id));

  if (signing) {
    const reports = chosen.map((d) => picked.get(d.id)!);
    const label = (d: Day): string => {
      const r = picked.get(d.id)!;
      return r.wholeDay ? "Ganzer Tag" : d.collect.windows.filter((w) => r.windowIds.includes(w.id)).map((w) => w.label).join(", ");
    };
    const submitMember = async (body: MemberBody): Promise<Done> => {
      const r = await api.signupDays({ ...body, days: reports });
      const lines = r.days.map((x) => {
        const d = days.find((y) => y.id === x.dayId)!;
        return `${shortDate(d.day)}: ${"error" in x ? x.error : STATUS_TEXT[x.status] ?? x.status}`;
      });
      const ok = r.days.filter((x) => !("error" in x)).length;
      return { title: daysTitle(ok), lines, verifyMail: r.verifyMail };
    };
    return (
      <SignUp
        summary={<ul className="picked">{chosen.map((d) => <li key={d.id}>{dateText(d.day)} · {label(d)}</li>)}</ul>}
        guestNotice={chosen.length > 1 ? `Als Gast meldest du dich zuerst für ${shortDate(chosen[0]!.day)} an; die weiteren Tage meldest du danach noch einmal hier.` : undefined}
        devicePersons={persons} siteKey={siteKey}
        submitMember={submitMember}
        submitGuest={(body) => api.guest({ ...body, day: reports[0]! })}
        onDone={onDone} />
    );
  }

  return (
    <div className="collect">
      <div className="day-tabs" role="tablist" aria-label="Tage" tabIndex={-1} onKeyDown={(e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        const i = days.findIndex((d) => d.id === day.id) + (e.key === "ArrowRight" ? 1 : -1);
        const next = days[(i + days.length) % days.length]!;
        setActive(next.id);
        e.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[days.indexOf(next)]?.focus();
      }}>
        {days.map((d) => (
          <button key={d.id} type="button" role="tab" aria-selected={d.id === day.id} tabIndex={d.id === day.id ? 0 : -1} className="tcw-tab" onClick={() => setActive(d.id)}>
            {shortDate(d.day)}
            {(picked.has(d.id) || d.collect.mine.some((m) => ownIds.has(m.personId))) && <span className="dot" aria-label="gemeldet" />}
          </button>
        ))}
      </div>
      <h3>{dateText(day.day)}</h3>
      <DayStrip c={c} ownIds={ownIds} />
      <p className="need num">
        {c.need === null ? `${c.taken} gemeldet, Bedarf folgt` : `${Math.min(c.taken, c.need)} von ${c.need} gebraucht`}
        {c.waitlist > 0 ? ` · ${c.waitlist} auf Reserve` : ""}
      </p>
      {mine.map((m) => (
        <p key={m.personId} className="badge badge--own">
          {persons.length > 1 ? `${persons.find((p) => p.id === m.personId)?.label ?? ""}: ` : "Du bist "}{STATUS_TEXT[m.status] ?? "gemeldet"}
        </p>
      ))}
      {everyoneIn ? null : !c.open && <p className="badge badge--closed">Anmeldung geschlossen</p>}
      {!everyoneIn && c.open && (
        <fieldset className="choices">
          <legend>Wann kannst du?</legend>
          <label className="choice">
            <input type="checkbox" checked={report?.wholeDay ?? false}
              onChange={(e) => set(e.target.checked ? { dayId: day.id, wholeDay: true, windowIds: [] } : null)} />
            <span>Ganzer Tag</span>
          </label>
          {c.windows.map((w) => (
            <label key={w.id} className="choice">
              <input type="checkbox" checked={!report?.wholeDay && (report?.windowIds.includes(w.id) ?? false)} onChange={() => toggleWindow(w.id)} />
              <span>{w.label}</span> <span className="num">{w.starts}–{w.ends}</span>
            </label>
          ))}
          {((c.need !== null && c.taken >= c.need) || c.waitlist > 0) && <p className="hint">Für diesen Tag hat es genug. Du kommst auf die Reserve.</p>}
        </fieldset>
      )}
      <p className="hint">Die Einsatzleitung teilt die Schichten später ein. Deine Einteilung kommt per Mail.</p>
      <div className="sheet__bar">
        <button type="button" className="tcw-btn tcw-btn--primary big" disabled={chosen.length === 0} onClick={() => setSigning(true)}>
          {submitText(chosen.length)}
        </button>
      </div>
    </div>
  );
}
