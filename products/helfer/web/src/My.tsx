import { useEffect, useRef, useState, type JSX } from "react";
import { googleCalendarUrl, helferCalendarEntry } from "@tcw/shared";
import { api, type MemberRegistration } from "./api.js";
import { useI18n } from "@tcw/tournament-ui";
import { useFormat } from "./format.js";
import { PointsMeter } from "./Team.js";
import { ConfirmButton, Message } from "./ui.js";

type Data = Awaited<ReturnType<typeof api.my>>;

/** availabilityText in packages/core/src/services/helfer/member-views.ts; messages.test.ts pins it. */
export const WHOLE_DAY = "Ganzer Tag";

export function Registration({ r, who, action, index }: Readonly<{ r: MemberRegistration; who?: string; action?: JSX.Element; index?: number }>): JSX.Element {
  const { t } = useI18n();
  const f = useFormat();
  // The shift, or in collect mode the reported time until the plan is published.
  let when = t("reg.planFollows");
  if (r.shift) when = `${r.shift.label}, ${f.time(r.shift.starts, r.shift.ends)}`;
  // The server says "Ganzer Tag" (also in German mails); time window names are admin data and stay as entered.
  else if (r.availability) when = t("reg.availabilityPlanFollows", { availability: r.availability === WHOLE_DAY ? t("collect.wholeDay") : r.availability });
  return (
    <li className={`reg reg--${r.status}`} style={index === undefined ? undefined : { ["--i" as string]: index }}>
      <div className="reg__main">
        <span className="reg__event">{r.event}</span>
        <span className="reg__when">{f.dateText(r.day)} · {when}</span>
        {who && <span className="reg__who">{who}</span>}
      </div>
      <span className={`badge badge--${r.status}`}>
        {r.status === "waitlisted" && r.waitlistPosition ? t("reg.reservePlace", { n: r.waitlistPosition }) : f.status(r.status)}
      </span>
      {action}
    </li>
  );
}

/** "In den Kalender": .ics from the server (a plain link, so iOS opens Calendar) and Google Calendar. */
function CalendarLinks({ r }: Readonly<{ r: MemberRegistration }>): JSX.Element {
  const { t } = useI18n();
  return (
    <div className="reg__calendar" role="group" aria-label={t("cal.label", { event: r.event })}>
      <a className="tcw-btn" href={`/api/my/calendar/${r.id}`}>{t("cal.ics")}</a>
      <a className="tcw-btn" href={googleCalendarUrl(helferCalendarEntry(r))} target="_blank" rel="noopener noreferrer">{t("cal.google")}</a>
    </div>
  );
}

/** "Meine Einsätze": only on a device that knows the person. */
export function My({ onForget, onEvents }: Readonly<{ onForget: () => void; onEvents: () => void }>): JSX.Element {
  const { t, locale, translateKnown } = useI18n();
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const upcomingTitle = useRef<HTMLHeadingElement>(null);
  const load = (): Promise<void> => api.my().then(setData, () => setFailed(true));
  useEffect(() => { void load(); }, []);

  if (failed) return <Message kind="error">{t("my.loadError")}</Message>;
  if (!data) return <div className="skeleton" aria-busy="true" />;
  if (data.persons.length === 0) {
    return (
      <div className="empty">
        <p>{t("my.unknown")}</p>
        <p>{t("my.unknownHelp")}</p>
        <button type="button" className="tcw-btn tcw-btn--arrow" onClick={onEvents}>{t("my.toEvents")}</button>
      </div>
    );
  }
  // The "Austragen" button is gone with its row: the message says what happened, focus goes to the list heading.
  const cancel = async (id: number): Promise<void> => {
    await api.cancel(id);
    await load();
    setCancelled(true);
    upcomingTitle.current?.focus();
  };
  const name = (id: number): string | undefined => (data.persons.length > 1 ? data.persons.find((p) => p.id === id)?.label : undefined);
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Zurich" });
  const upcoming = data.registrations.filter((r) => r.day >= today && (r.status === "registered" || r.status === "waitlisted"));
  const done = data.registrations.filter((r) => !upcoming.includes(r));
  return (
    <>
      <section>
        <h2 className="section-title" ref={upcomingTitle} tabIndex={-1}>{t("my.upcoming")}</h2>
        {cancelled && <Message kind="success">{t("my.cancelled")}</Message>}
        {upcoming.length === 0 ? <p className="empty">{t("my.noUpcoming")}</p> : (
          <ul className="regs is-entering">
            {upcoming.map((r, i) => (
                <Registration key={r.id} index={i} r={r} who={name(r.personId)} action={<>
                  {r.status === "registered" && <CalendarLinks r={r} />}
                  {r.cancellable
                    ? <ConfirmButton label={r.status === "waitlisted" ? t("reg.leaveReserve") : t("reg.cancel")} confirm={t("reg.cancelConfirm")} danger
                        onConfirm={() => cancel(r.id)} />
                    : <span className="hint">{t("reg.cancelTooLate")}</span>}
                </>} />
            ))}
          </ul>
        )}
      </section>
      {done.length > 0 && (
        <section>
          <h2 className="section-title">{t("my.season")}</h2>
          <ul className="regs">{done.map((r) => <Registration key={r.id} r={r} who={name(r.personId)} />)}</ul>
        </section>
      )}
      {/* Only IC players have a team; the server lists a family's shared team once. */}
      {data.teams.length > 0 && (
        <section className="panel">
          <h2 className="section-title">{t("my.points")}</h2>
          {data.teams.map((team) => (
            <div key={team.id} className="my-team">
              <h3 className="my-team__name">{translateKnown(team.name)}</h3>
              <PointsMeter team={team} />
            </div>
          ))}
        </section>
      )}
      <section className="panel">
        <h2 className="section-title">{t("my.device")}</h2>
        <p>{t("app.knownAs", { names: new Intl.ListFormat(locale, { type: "conjunction" }).format(data.persons.map((p) => p.label)) })}</p>
        <ConfirmButton label={t("my.forget")} confirm={t("my.forgetConfirm")} onConfirm={async () => { await api.forget(); onForget(); }} />
      </section>
    </>
  );
}
