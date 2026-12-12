import { useCallback, useEffect, useRef, useState, type FormEvent, type JSX } from "react";
import { googleCalendarUrl, helferCalendarEntry } from "@tcw/shared";
import { api, ApiError, type MemberRegistration } from "./api.js";
import { useI18n } from "@tcw/tournament-ui";
import { useFormat, useServerText } from "./format.js";
import { PointsMeter } from "./Team.js";
import { ConfirmButton, Message, Turnstile } from "./ui.js";

type Data = Awaited<ReturnType<typeof api.my>>;

/** availabilityText in packages/core/src/services/helfer/member-views.ts; messages.test.ts pins it. */
export const WHOLE_DAY = "Ganzer Tag";

export function registrationWhen(r: MemberRegistration, t: (k: string, p?: Record<string, string>) => string, f: ReturnType<typeof useFormat>): string {
  if (r.shift) return `${r.shift.label}, ${f.time(r.shift.starts, r.shift.ends)}`;
  if (r.availability) return t("reg.availabilityPlanFollows", { availability: r.availability === WHOLE_DAY ? t("collect.wholeDay") : r.availability });
  return t("reg.planFollows");
}

export function Registration({ r, who, action, index }: Readonly<{ r: MemberRegistration; who?: string; action?: JSX.Element; index?: number }>): JSX.Element {
  const { t } = useI18n();
  const f = useFormat();
  const when = registrationWhen(r, t, f);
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

/** "In Kalender speichern": .ics from the server (a plain link, so iOS opens Calendar) and Google Calendar. */
function CalendarLinks({ r }: Readonly<{ r: MemberRegistration }>): JSX.Element {
  const { t } = useI18n();
  return (
    <div className="reg__calendar">
      <a className="tcw-btn" href={`/api/my/calendar/${r.id}`}>{t("cal.ics")}</a>
      <a className="tcw-btn" href={googleCalendarUrl(helferCalendarEntry(r))} target="_blank" rel="noopener noreferrer">{t("cal.google")}</a>
    </div>
  );
}

/** Standalone device verification entry on /einsaetze (and /team when unverified): no sign-up required. */
function DeviceAccess({ siteKey, onEvents }: Readonly<{ siteKey: string | null; onEvents: () => void }>): JSX.Element {
  const { t } = useI18n();
  const serverText = useServerText();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<{ text: string; server: boolean } | null>(null);
  const [token, setToken] = useState<string | undefined>();
  const [widget, setWidget] = useState(0);
  const [checkFailed, setCheckFailed] = useState(false);
  const onToken = useCallback((v: string | undefined) => { setToken(v); if (v) setCheckFailed(false); }, []);
  const onCheckError = useCallback(() => setCheckFailed(true), []);
  const newWidget = (): void => { setCheckFailed(false); setWidget((w) => w + 1); };
  const needsCheck = siteKey !== null && token === undefined;

  const submit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    const addr = email.trim();
    if (!addr || busy) return;
    setBusy(true);
    setError(null);
    setSent(false);
    try {
      await api.requestDevice(addr, token);
      setSent(true);
    } catch (err) {
      setError(err instanceof ApiError ? { text: err.message, server: true } : { text: "common.offline", server: false });
    } finally {
      setBusy(false);
      setToken(undefined);
      newWidget();
    }
  };

  return (
    <section className="panel access-card">
      <h2 className="access-card__title">{t("my.accessTitle")}</h2>
      <p>{t("my.accessText")}</p>
      <form onSubmit={(e) => void submit(e)}>
        <label className="field">
          <span>{t("signup.email")}</span>
          <input name="email" type="email" autoComplete="email" inputMode="email" required maxLength={200}
            value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <Turnstile key={widget} siteKey={siteKey} onToken={onToken} onError={onCheckError} />
        {checkFailed && (
          <Message kind="error">
            {t("signup.checkFailed")} <button type="button" className="tcw-btn" onClick={newWidget}>{t("signup.checkRetry")}</button>
          </Message>
        )}
        <div className="panel__bar">
          <button type="submit" className="tcw-btn tcw-btn--primary big" disabled={busy || needsCheck}>{t("my.accessSubmit")}</button>
        </div>
      </form>
      {sent && (
        <Message kind="info">
          <p className="msg__p">{t("my.accessSent")}</p>
          <p className="msg__p hint">{t("my.accessBrowserHint")}</p>
        </Message>
      )}
      {error && (
        <Message kind="error">
          {error.server ? serverText(error.text) : t(error.text)}{" "}
          <button type="button" className="tcw-btn" onClick={() => setError(null)}>{t("signup.checkRetry")}</button>
        </Message>
      )}
      <div className="access-card__secondary">
        <p className="hint">{t("my.accessOr")}</p>
        <button type="button" className="tcw-btn tcw-btn--arrow" onClick={onEvents}>{t("my.toEvents")}</button>
      </div>
    </section>
  );
}

/** "Meine Einsätze": verified devices see their shifts, calendar & team points; new devices can request a link here. */
export function My({ siteKey, onForget, onEvents, onSync }: Readonly<{
  siteKey: string | null; onForget: () => void; onEvents: () => void; onSync: () => Promise<void>;
}>): JSX.Element {
  const { t, locale, translateKnown } = useI18n();
  const f = useFormat();
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const upcomingTitle = useRef<HTMLHeadingElement>(null);
  const latest = useRef(0);
  const load = useCallback((): Promise<void> => {
    const run = ++latest.current;
    setLoading(true);
    setFailed(false);
    return api.my().then(
      (d) => { if (run === latest.current) { setData(d); setLoading(false); } },
      () => { if (run === latest.current) { setFailed(true); setLoading(false); } },
    );
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (failed) {
    return (
      <Message kind="error">
        {t("my.loadError")} <button type="button" className="tcw-btn" onClick={() => void load()}>{t("signup.checkRetry")}</button>
      </Message>
    );
  }
  if (!data) return <div className="skeleton" aria-busy="true" />;
  if (data.persons.length === 0) return <DeviceAccess siteKey={siteKey} onEvents={onEvents} />;

  // The "Austragen" button is gone with its row: refresh both My and App (Team tab + header) together.
  const cancel = async (id: number): Promise<void> => {
    await api.cancel(id);
    await Promise.all([load(), onSync()]);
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
            {upcoming.map((r, i) => {
              const when = registrationWhen(r, t, f);
              const ctx = `${r.event} · ${f.dateText(r.day)} · ${when}`;
              return (
                <Registration key={r.id} index={i} r={r} who={name(r.personId)} action={<>
                  {r.status === "registered" && <CalendarLinks r={r} />}
                  {r.cancellable
                    ? <ConfirmButton label={r.status === "waitlisted" ? t("reg.leaveReserve") : t("reg.cancel")}
                        confirm={r.status === "waitlisted" ? t("reg.leaveReserveConfirm") : t("reg.cancelConfirm")}
                        context={ctx} danger onConfirm={() => cancel(r.id)} />
                    : <span className="hint">{t("reg.cancelTooLate")}</span>}
                </>} />
              );
            })}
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
        <section className="panel" aria-busy={loading}>
          <h2 className="section-title">{t("my.points")}</h2>
          {loading ? <div className="skeleton" aria-busy="true" /> : data.teams.map((team) => (
            <div key={team.id} className="my-team">
              <h3 className="my-team__name">{translateKnown(team.name)}</h3>
              <PointsMeter team={team} />
            </div>
          ))}
        </section>
      )}
      <section className="panel">
        <h2 className="section-title">{t("my.device")}</h2>
        <p>{t(data.persons.length > 1 ? "app.knownAsPlural" : "app.knownAs", {
          names: new Intl.ListFormat(locale, { type: "conjunction" }).format(data.persons.map((p) => p.label)),
        })}</p>
        <ConfirmButton label={t("my.forget")} confirm={t("my.forgetConfirm")} onConfirm={async () => { await api.forget(); onForget(); }} />
      </section>
    </>
  );
}
