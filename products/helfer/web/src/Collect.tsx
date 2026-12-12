import { useEffect, useRef, useState, type JSX } from "react";
import { api, type DayReport, type MemberCollectDay, type MemberEvent, type PersonChoice } from "./api.js";
import { useI18n } from "@tcw/tournament-ui";
import { useFormat, useServerText } from "./format.js";
import { SignUp, type Done, type MemberBody } from "./SignUp.js";
import { focusFirst, TagRow } from "./ui.js";

type Day = MemberEvent["days"][number] & { collect: MemberCollectDay };
type T = Pick<ReturnType<typeof useI18n>, "t" | "tp">;

/** The day as a tag strip: registered against the need (no need yet: only the registered). */
export function DayStrip({ c, ownIds, count = true }: Readonly<{ c: MemberCollectDay; ownIds: Set<number>; count?: boolean }>): JSX.Element {
  const { t } = useI18n();
  const need = c.need ?? c.taken;
  // No need yet: the day takes everyone, so not "voll".
  const parts = [t("collect.reported", { n: c.taken }), t("collect.needFollows")];
  if (c.waitlist > 0) parts.push(t("tags.onReserve", { n: c.waitlist }));
  const label = c.need === null ? parts.join(", ") : undefined;
  return <TagRow shift={{ taken: c.taken, max: need, min: need, waitlist: c.waitlist, mine: c.mine }} ownIds={ownIds} label={label} count={count && c.need !== null} />;
}

export function dayState(c: MemberCollectDay, { t, tp }: T): string {
  if (c.need === null) return t("collect.needFollows");
  const missing = c.need - c.taken;
  return missing > 0 ? tp("badge.missing", missing) : t("collect.enough");
}

/** "Verfügbarkeit gemeldet" / "auf Reserve" for one day; anything else counts as reported. */
const dayStatus = (status: string, t: T["t"]): string => (status === "registered" || status === "waitlisted" ? t(`collect.status.${status}`) : t("collect.status.reported"));
const dayIsReserve = (c: MemberCollectDay): boolean => (c.need !== null && c.taken >= c.need) || c.waitlist > 0;

interface Props { event: MemberEvent; startDay: number; persons: PersonChoice[]; siteKey: string | null; onDone: (ok: boolean) => void }

/** Collect mode (Waidcup): per day "Wann kannst du?", several days, then one sign-up. Shifts come later by mail. */
export function CollectSheet({ event, startDay, persons, siteKey, onDone }: Readonly<Props>): JSX.Element {
  const { t, tp } = useI18n();
  const f = useFormat();
  const serverText = useServerText();
  const ownIds = new Set(persons.map((p) => p.id));
  const days = event.days.filter((d): d is Day => d.collect !== undefined);
  const [active, setActive] = useState(startDay);
  const [picked, setPicked] = useState<Map<number, DayReport>>(new Map());
  const [signing, setSigning] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  // Back from the sign-up: its button is gone, so focus goes to the day tabs (the page behind is inert).
  useEffect(() => { if (!signing) focusFirst(root.current); }, [signing]);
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
      return r.wholeDay ? t("collect.wholeDay") : d.collect.windows.filter((w) => r.windowIds.includes(w.id)).map((w) => w.label).join(", ");
    };
    const submitMember = async (body: MemberBody, personLabel: string): Promise<Done> => {
      const r = await api.signupDays({ ...body, days: reports });
      const lines = r.days.map((x) => {
        const d = days.find((y) => y.id === x.dayId)!;
        if ("error" in x) return `${f.shortDate(d.day)}: ${serverText(x.error)}`;
        const detail = x.status === "waitlisted" ? t("collect.resultReserve") : t("collect.resultRegistered");
        return `${f.shortDate(d.day)} (${label(d)}): ${detail}`;
      });
      const ok = r.days.filter((x) => !("error" in x)).length;
      return ok === 0
        ? { title: "collect.failed", lines, verifyMail: r.verifyMail, failed: true, personLabel }
        : { title: "collect.doneDays", count: ok, lines, verifyMail: r.verifyMail, personLabel };
    };
    const anyReserve = chosen.some((d) => dayIsReserve(d.collect));
    const alreadyInAll = new Set(
      persons.filter((p) => chosen.every((d) => d.collect.mine.some((m) => m.personId === p.id))).map((p) => p.id),
    );
    return (
      <SignUp
        summary={(
          <ul className="picked">
            {chosen.map((d) => (
              <li key={d.id}>
                {f.dateText(d.day)} · {label(d)}
                {dayIsReserve(d.collect) ? ` (${t("collect.status.waitlisted")})` : ` (${t("collect.status.availability")})`}
              </li>
            ))}
          </ul>
        )}
        notice={anyReserve ? t("collect.reserveSummaryNotice") : undefined}
        guestNotice={chosen.length > 1 ? t("collect.guestFirstDay", { day: f.shortDate(chosen[0]!.day) }) : undefined}
        devicePersons={persons} alreadyInIds={alreadyInAll} siteKey={siteKey}
        submitMember={submitMember}
        submitGuest={(body) => api.guest({ ...body, day: reports[0]! })}
        onDone={onDone}
        onBack={() => setSigning(false)} />
    );
  }

  return (
    <div className="collect" ref={root}>
      <div className="day-tabs" role="tablist" aria-label={t("collect.days")} tabIndex={-1} onKeyDown={(e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        const i = days.findIndex((d) => d.id === day.id) + (e.key === "ArrowRight" ? 1 : -1);
        const next = days[(i + days.length) % days.length]!;
        setActive(next.id);
        e.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[days.indexOf(next)]?.focus();
      }}>
        {days.map((d) => (
          <button key={d.id} type="button" role="tab" aria-selected={d.id === day.id} tabIndex={d.id === day.id ? 0 : -1} className="tcw-tab" onClick={() => setActive(d.id)}>
            {f.shortDate(d.day)}
            {(picked.has(d.id) || d.collect.mine.some((m) => ownIds.has(m.personId))) && <><span className="dot" aria-hidden="true" /><span className="sr">{` (${t("collect.status.reported")})`}</span></>}
          </button>
        ))}
      </div>
      <h3>{f.dateText(day.day)}</h3>
      {/* The line below already says "n von m gebraucht". */}
      <DayStrip c={c} ownIds={ownIds} count={false} />
      <p className="need num">
        {c.need === null ? `${t("collect.reported", { n: c.taken })}, ${t("collect.needFollows")}` : t("collect.ofNeeded", { n: Math.min(c.taken, c.need), need: c.need })}
        {c.waitlist > 0 ? ` · ${t("tags.onReserve", { n: c.waitlist })}` : ""}
      </p>
      {mine.map((m) => (
        <p key={m.personId} className="badge badge--own">
          {persons.length > 1
            ? `${persons.find((p) => p.id === m.personId)?.label ?? ""}: ${dayStatus(m.status, t)}`
            : t("collect.youAre", { status: dayStatus(m.status, t) })}
        </p>
      ))}
      {everyoneIn ? null : !c.open && <p className="badge badge--closed">{t("shift.closed")}</p>}
      {!everyoneIn && c.open && (
        <fieldset className="choices">
          <legend>{t("collect.when")}</legend>
          <label className="choice">
            <input type="checkbox" checked={report?.wholeDay ?? false}
              onChange={(e) => set(e.target.checked ? { dayId: day.id, wholeDay: true, windowIds: [] } : null)} />
            <span>{t("collect.wholeDay")}</span>
          </label>
          {c.windows.map((w) => (
            <label key={w.id} className="choice">
              <input type="checkbox" checked={!report?.wholeDay && (report?.windowIds.includes(w.id) ?? false)} onChange={() => toggleWindow(w.id)} />
              <span>{w.label}</span> <span className="num">{f.time(w.starts, w.ends)}</span>
            </label>
          ))}
          {dayIsReserve(c) && <p className="hint">{t("collect.enoughHint")}</p>}
        </fieldset>
      )}
      <p className="hint">{t("collect.planHint")}</p>
      <div className="sheet__bar">
        <button type="button" className="tcw-btn tcw-btn--primary big" disabled={chosen.length === 0} onClick={() => setSigning(true)}>
          {chosen.length === 0 ? t("collect.pickDay") : (chosen.every((d) => dayIsReserve(d.collect)) ? t("shift.toReserve") : tp("collect.submit", chosen.length))}
        </button>
      </div>
    </div>
  );
}
