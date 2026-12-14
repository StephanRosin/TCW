/**
 * Startseite "Heute beim TCW": Foto mit Datum, Wetter und den Links zu den anderen TCW-Apps (nur
 * hier), Platzbelegung Stunde für Stunde, die nächsten Interclub-Termine bzw. letzten Resultate,
 * die Clubagenda und der nächste Helfereinsatz.
 */
import { useEffect, useRef, useState, type JSX, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  formatClock,
  formatTimeSpan,
  parseDay,
  parseGermanDayMonth,
  type AgendaEvent,
  type CourtBooking,
  type CourtsResponse,
  type CurrentWeather,
  type MatchesResponse,
  type NextHelferEvent,
  type ResultType,
  type ScheduledMatch,
  type SiteSettings,
} from "@tcw/shared";
import { publicApi } from "../../api/client.js";
import { useResource, type ResourceState } from "../../api/useResource.js";
import { useI18n } from "../../i18n/I18nProvider.js";
import { GOTCOURTS_URL } from "../../components/SiteHeader.js";
import { webcamSrc } from "../plaetze/PlaetzeView.js";
import { clockTime, useCourts } from "../plaetze/useCourts.js";
import { TeamPhotoModal } from "../teams/TeamPhotoModal.js";
import { formatRoundDate, showCalendarFirst, upcomingRounds } from "../matches/calendar.js";
import "./start.css";

const ZONE = "Europe/Zurich";
const HELFER_URL = "https://helfer.sterostxc.ch/";
const APPS = [
  { key: "start.app.helfer", url: HELFER_URL },
  { key: "start.app.cm", url: "https://tcw-cm.sterostxc.ch/", flag: "showCmLink" },
  { key: "start.app.waidcup", url: "https://waidcup.sterostxc.ch/", flag: "showWaidcupLink" },
] as const satisfies ReadonlyArray<{ key: string; url: string; flag?: keyof SiteSettings }>;
const ROWS = 3;

const ICONS = {
  external: "M6 18L18 6M7 6h11v11",
  arrow: "M3 12h17M13 5l7 7-7 7",
  left: "M15 5l-7 7 7 7",
  right: "M9 5l7 7-7 7",
  camera: "M4 7h4l2-3h4l2 3h4q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V9q0-2 2-2M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  heart: "M12 21 4 13C-3 6 6-2 12 6 18-2 27 6 20 13Z",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2M12 21v2M1 12h2M21 12h2M4 4l1.5 1.5M18.5 18.5L20 20M20 4l-1.5 1.5M5.5 18.5L4 20",
  moon: "M21 13A9 9 0 1 1 11 3 7.8 7.8 0 0 0 21 13Z",
  cloud: "M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18Z",
  rain: "M7 15h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 6.5 4.3 4.3 0 0 0 7 15ZM8 18l-1 3M12 18l-1 3M16 18l-1 3",
  snow: "M7 15h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 6.5 4.3 4.3 0 0 0 7 15ZM8 19h.01M12 19h.01M16 19h.01M10 22h.01M14 22h.01",
  thunder: "M7 15h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 6.5 4.3 4.3 0 0 0 7 15ZM13 15l-3 4h4l-3 4",
  fog: "M4 9h16M4 13h16M6 17h12M8 5h8",
  close: "M6 6l12 12M18 6L6 18",
} as const;
type IconName = keyof typeof ICONS;

const WEATHER_ICON: Record<NonNullable<CurrentWeather["kind"]>, IconName> = {
  sun: "sun", clear: "moon", partly: "sun", cloudy: "cloud", fog: "fog", rain: "rain", snow: "snow", thunder: "thunder",
};

function Icon({ name }: Readonly<{ name: IconName }>): JSX.Element {
  return (
    <svg className="start-icon" aria-hidden="true" viewBox="0 0 24 24">
      <path d={ICONS[name]} />
    </svg>
  );
}

/** Today as "YYYY-MM-DD" and the hour in Zurich, whatever zone the visitor's device is in. */
function zurichNow(): { day: string; hour: number } {
  const now = new Date();
  return {
    day: new Intl.DateTimeFormat("sv-SE", { timeZone: ZONE }).format(now),
    hour: Number(new Intl.DateTimeFormat("en-GB", { timeZone: ZONE, hour: "2-digit", hour12: false }).format(now)),
  };
}

function isoDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Calendar block: big day number, short month below. */
function CalendarDay({ date }: Readonly<{ date: Date | null }>): JSX.Element {
  const { locale } = useI18n();
  if (!date) return <span className="start-cal" aria-hidden="true" />;
  return (
    <span className="start-cal">
      {String(date.getDate()).padStart(2, "0")}
      <small>{date.toLocaleDateString(locale, { month: "short" }).replace(".", "")}</small>
    </span>
  );
}

function AllLink({ href, children }: Readonly<{ href: string; children: ReactNode }>): JSX.Element {
  return (
    <a className="start-more" href={href}>
      {children} <Icon name="arrow" />
    </a>
  );
}

function ExternalLink({ href, className, children }: Readonly<{ href: string; className: string; children: ReactNode }>): JSX.Element {
  const { t } = useI18n();
  return (
    <a className={className} href={href} target="_blank" rel="noopener noreferrer">
      {children} <Icon name="external" />
      <span className="sr-only">({t("start.newTab")})</span>
    </a>
  );
}

function WeatherLine(): JSX.Element | null {
  const { t, locale } = useI18n();
  const state = useResource(() => publicApi.weather(), []);
  const weather = state.status === "ready" ? state.data.weather : null;
  if (!weather) return null;
  const temperature = new Intl.NumberFormat(locale, { style: "unit", unit: "celsius" }).format(weather.temperature);
  return (
    <p className="start-weather">
      {weather.kind && <Icon name={WEATHER_ICON[weather.kind]} />}
      <b>{temperature}</b> {weather.kind && t(`start.weather.${weather.kind}`)}
    </p>
  );
}

function Hero({ settings }: Readonly<{ settings: SiteSettings }>): JSX.Element {
  const [webcam, setWebcam] = useState<string | null>(null);
  const { t, locale } = useI18n();
  const today = new Date().toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: ZONE });
  // Phones: the short date leaves room for the weather on the same line.
  const todayShort = new Date().toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short", timeZone: ZONE });
  return (
    <section className="start-hero" aria-labelledby="start-title">
      <div className="start-wrap start-hero__inner">
        <div className="start-meta">
          <p className="start-kicker"><span className="start-kicker__long">{today}</span><span className="start-kicker__short">{todayShort}</span></p>
          <WeatherLine />
        </div>
        <h1 id="start-title">{t("start.title")}</h1>
        <div className="start-actions">
          <nav className="start-apps" aria-label={t("start.apps")}>
            {APPS.filter((app) => !("flag" in app) || settings[app.flag]).map((app) => (
              <ExternalLink key={app.key} href={app.url} className="start-apps__link">{t(app.key)}</ExternalLink>
            ))}
          </nav>
          <button type="button" className="start-cam" aria-haspopup="dialog" onClick={() => setWebcam(webcamSrc(Date.now()))}>
            <Icon name="camera" /> {t("start.webcam")}
          </button>
        </div>
      </div>
      {/* Portal: the hero is its own stacking context and would keep the dialog under the sticky header. */}
      {webcam && createPortal(<TeamPhotoModal src={webcam} title={t("plaetze.webcam")} onClose={() => setWebcam(null)} />, document.body)}
    </section>
  );
}

function CourtGraphic(): JSX.Element {
  return (
    <svg className="start-court__pic" aria-hidden="true" viewBox="0 0 80 42">
      <rect width="80" height="42" rx="4" />
      <path d="M5 4h70v34H5ZM5 9h70M5 33h70M21 9v24M59 9v24M21 21h38M40 1v40" />
    </svg>
  );
}

interface CourtDetail {
  name: string;
  period: string;
  booking: CourtBooking | null;
}

/** Native modal dialog: Escape and the close button close it, so does a click beside it. */
function CourtDialog({ detail, onClose }: Readonly<{ detail: CourtDetail; onClose: () => void }>): JSX.Element {
  const { t, language } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const { booking } = detail;
  return (
    <dialog
      ref={ref}
      className="start-dialog"
      aria-labelledby="start-dialog-title"
      onClose={onClose}
      onClick={(event) => event.target === ref.current && ref.current.close()}
    >
      <button type="button" className="start-round start-dialog__close" aria-label={t("start.close")} onClick={() => ref.current?.close()}>
        <Icon name="close" />
      </button>
      <p className="start-dialog__label">{detail.period}</p>
      <h2 id="start-dialog-title">{detail.name} · {t(booking ? "start.courtBusy" : "start.courtFree")}</h2>
      <p>
        {booking
          ? [formatTimeSpan(`${booking.from}–${booking.to}`, language), booking.who].filter(Boolean).join(" · ")
          : t("start.noBooking")}
      </p>
      <AllLink href="#plaetze">{t("start.courtDetails")}</AllLink>
    </dialog>
  );
}

function CourtHours({ data, staleSince }: Readonly<{ data: CourtsResponse; staleSince: Date | null }>): JSX.Element {
  const { t, language, locale } = useI18n();
  const first = data.hours[0]!.hour;
  const last = data.hours.at(-1)!.hour;
  // Follows the clock (the data reloads every full hour) until the visitor picks an hour themselves.
  const [picked, setPicked] = useState<number | null>(null);
  const hour = Math.min(Math.max(picked ?? zurichNow().hour, first), last);
  const setHour = (next: number): void => setPicked(next);
  const [detail, setDetail] = useState<CourtDetail | null>(null);
  const bookings = new Map((data.hours.find((entry) => entry.hour === hour)?.busy ?? []).map((b) => [b.court, b]));
  const free = data.courts.filter((court) => !bookings.has(court)).length;
  const clock = (h: number): string => `${String(h).padStart(2, "0")}:00`;
  const period = formatTimeSpan(`${clock(hour)}–${clock(hour + 1)}`, language);
  return (
    <>
      <CourtsHead>
        <p className="start-courts__count" aria-live="polite">
          {t("start.courtsFree", { free, total: data.courts.length })}
          {staleSince && <span className="start-courts__stale">{t("plaetze.staleSince", { time: clockTime(staleSince, locale) })}</span>}
        </p>
      </CourtsHead>
      <ul className="start-courts__list">
        {data.courts.map((court) => {
          const booking = bookings.get(court) ?? null;
          const number = /\d+/.exec(court)?.[0] ?? court;
          const name = t("start.court", { n: number });
          return (
            <li key={court} className={booking ? "start-court" : "start-court start-court--free"}>
              <button
                type="button"
                aria-haspopup="dialog"
                aria-label={`${name}: ${t(booking ? "start.courtBusy" : "start.courtFree")}. ${t("start.courtOpen", { court: name })}`}
                onClick={() => setDetail({ name, period, booking })}
              >
                <CourtGraphic />
                <span aria-hidden="true">{number} · {t(booking ? "start.courtBusy" : "start.courtFree")}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="start-courts__time">
        <button type="button" className="start-round" aria-label={t("start.earlier")} disabled={hour <= first} onClick={() => setHour(hour - 1)}>
          <Icon name="left" />
        </button>
        <span>{period}</span>
        <button type="button" className="start-round" aria-label={t("start.later")} disabled={hour >= last} onClick={() => setHour(hour + 1)}>
          <Icon name="right" />
        </button>
      </div>
      {detail && <CourtDialog detail={detail} onClose={() => setDetail(null)} />}
    </>
  );
}

/** Heading with the free-court count, or why there is none. */
function CourtsHead({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  const { t } = useI18n();
  return (
    <div className="start-courts__head">
      <h2 id="start-courts-title">{t("plaetze.occupancy")}</h2>
      {children}
    </div>
  );
}

function Courts(): JSX.Element {
  const { t } = useI18n();
  const { state, staleSince } = useCourts();
  const ready = state.status === "ready" && state.data.available && state.data.courts.length > 0 && state.data.hours.length > 0;
  return (
    <section className="start-courts" aria-labelledby="start-courts-title">
      <div className="start-wrap start-courts__inner">
        {ready ? (
          <CourtHours data={state.data} staleSince={staleSince} />
        ) : (
          <CourtsHead>
            {state.status !== "loading" && <p className="start-courts__count">{t("plaetze.occupancyUnavailable")}</p>}
          </CourtsHead>
        )}
        <div className="start-courts__links">
          <AllLink href="#plaetze">{t("start.courtDetails")}</AllLink>
        </div>
        <ExternalLink href={GOTCOURTS_URL} className="start-more start-courts__book">{t("plaetze.book")}</ExternalLink>
      </div>
    </section>
  );
}

interface DatedMatch {
  match: ScheduledMatch;
  date: Date | null;
}

/** "NLC Herren (Grp 1)" without the group, which tells a visitor nothing here. */
function leagueName(liga: string): string {
  return liga.replace(/\(Grp\.?\s*\d+\)\s*$/i, "").trimEnd();
}

function MatchRow({ item, done, onOpen }: Readonly<{ item: DatedMatch; done: boolean; onOpen: (match: ScheduledMatch) => void }>): JSX.Element {
  const { t, language, translateKnown } = useI18n();
  const { match } = item;
  const opponent = match.isHomeOwn ? match.away : match.home;
  const [home = "", away = ""] = match.result.split(":").map((part) => part.trim());
  const [own, other] = match.isHomeOwn ? [home, away] : [away, home];
  const info = (
    <>
      <CalendarDay date={item.date} />
      <span className="start-row__info">
        <strong>{translateKnown(leagueName(match.liga))}</strong>
        <span>{t("start.against", { team: opponent })}</span>
      </span>
    </>
  );
  if (!done) {
    return (
      <li className="start-row">
        {info}
        <span className="start-row__side">
          {match.time && formatClock(match.time, language)}
          <small>{t(match.isHomeOwn ? "start.home" : "start.away")}</small>
        </span>
      </li>
    );
  }
  const score = (
    <span className={Number(own) > Number(other) ? "start-score start-score--won" : "start-score"}>
      <span aria-hidden="true">{own} : {other}</span>
      <span className="sr-only">{t("start.score", { own, other })}</span>
    </span>
  );
  const openable = match.encountId > 0 && match.validated;
  return (
    <li className="start-row">
      {openable ? (
        <button type="button" className="start-row__button" onClick={() => onOpen(match)}>
          {info}
          {score}
        </button>
      ) : (
        <>
          {info}
          {score}
        </>
      )}
    </li>
  );
}

function Interclub({ data, failed, showMatches, onOpenEncount }: Readonly<{
  data: MatchesResponse | null;
  failed: boolean;
  showMatches: boolean;
  onOpenEncount: (encountId: number, year: string, type: ResultType) => void;
}>): JSX.Element {
  const { t, locale } = useI18n();
  const [tab, setTab] = useState<"upcoming" | "results">("upcoming");
  const done = !showMatches || tab === "results";
  const today = zurichNow().day;
  const calendar = !done && data && showCalendarFirst(data) ? data.calendar : undefined;
  const rounds = calendar ? upcomingRounds(calendar, today).slice(0, ROWS) : [];
  const dated: DatedMatch[] = (data?.matches ?? []).map((match) => ({
    match,
    date: parseGermanDayMonth(match.date, Number(match.year || data?.year)),
  }));
  const rows = done
    ? dated.filter((item) => item.match.result !== "").sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0))
    : dated.filter((item) => item.match.result === "" && item.date !== null && isoDay(item.date) >= today);
  const open = (match: ScheduledMatch): void => onOpenEncount(match.encountId, match.year, match.playoff ? "tableau" : "encount");
  return (
    <section className="start-block" aria-labelledby="start-ic-title">
      <div className="start-block__head">
        <h2 id="start-ic-title">{t("start.interclub")} {done ? data?.year : calendar?.year}</h2>
        {showMatches && (
          <div className="start-tabs">
            <button type="button" aria-pressed={!done} onClick={() => setTab("upcoming")}>{t("start.upcoming")}</button>
            <button type="button" aria-pressed={done} onClick={() => setTab("results")}>{t("start.results")}</button>
          </div>
        )}
      </div>
      {failed && <p className="start-empty">{t("matches.loadError")}</p>}
      {data && rows.length === 0 && rounds.length === 0 && <p className="start-empty">{t(done ? "start.noResults" : "start.noUpcoming")}</p>}
      <ul className="start-list">
        {rows.length === 0 && rounds.map((entry) => (
          <li className="start-row" key={entry.number}>
            <CalendarDay date={parseDay(entry.date)} />
            <span className="start-row__info">
              <strong>{t("ic.groups")} · {t("matches.round", { round: entry.number })}</strong>
              <span>{formatRoundDate(entry, locale)}</span>
            </span>
          </li>
        ))}
        {rows.slice(0, ROWS).map((item) => (
          <MatchRow key={`${item.match.encountId}-${item.match.date}-${item.match.liga}`} item={item} done={done} onOpen={open} />
        ))}
      </ul>
      <AllLink href={done ? "#results" : "#matches"}>{t(done ? "start.allResults" : "start.allUpcoming")}</AllLink>
    </section>
  );
}

/**
 * The rest of the club's date label after the first day: "18:30 - 22:00" (one day) or
 * "- 05.07.2027" / "18:00 - 05.07.2027" (several days, then only the last day is shown).
 */
function agendaWhen(rest: string, t: (key: string, params?: Record<string, string>) => string, language: string, locale: string): string {
  const end = /(\d{1,2}\.\d{1,2}\.\d{4})$/.exec(rest)?.[1];
  const endDay = end ? parseDay(end) : null;
  if (endDay) return t("start.until", { date: endDay.toLocaleDateString(locale, { day: "numeric", month: "long" }) });
  return formatTimeSpan(rest, language);
}

function AgendaRow({ event }: Readonly<{ event: AgendaEvent }>): JSX.Element {
  const { t, language, locale, translateKnown } = useI18n();
  const [dayPart = "", ...rest] = event.dateLabel.trim().split(/\s+/);
  const when = rest.length > 0 ? agendaWhen(rest.join(" "), t, language, locale) : "";
  const content = (
    <>
      <CalendarDay date={parseDay(dayPart)} />
      <span className="start-row__info">
        <strong>{event.title}</strong>
        <span>{[when, event.provisional ? t("agenda.provisional") : translateKnown(event.category)].filter(Boolean).join(" · ")}</span>
      </span>
    </>
  );
  if (!event.detailUrl) return <li className="start-row">{content}</li>;
  return (
    <li className="start-row">
      <ExternalLink href={event.detailUrl} className="start-row__button">{content}</ExternalLink>
    </li>
  );
}

function Agenda(): JSX.Element {
  const { t } = useI18n();
  const state = useResource(() => publicApi.agenda(), []);
  const events = state.status === "ready" ? state.data.events : [];
  return (
    <section className="start-block" aria-labelledby="start-agenda-title">
      <div className="start-block__head">
        <h2 id="start-agenda-title">{t("start.agenda")}</h2>
      </div>
      {state.status === "ready" && events.length === 0 && <p className="start-empty">{t("agenda.empty")}</p>}
      {state.status === "error" && <p className="start-empty">{t("agenda.loadError")}</p>}
      <ul className="start-list">
        {events.slice(0, ROWS).map((event) => <AgendaRow key={`${event.dateLabel}-${event.title}`} event={event} />)}
      </ul>
      <AllLink href="#agenda">{t("start.allEvents")}</AllLink>
    </section>
  );
}

function helferWhen(event: NextHelferEvent, locale: string, language: string): string {
  const day = parseDay(event.day)?.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) ?? event.day;
  if (!event.from || !event.to) return day;
  const span = formatTimeSpan(`${event.from}–${event.to}`, language);
  return `${day} · ${span}`;
}

function Helfer(): JSX.Element {
  const { t, locale, language } = useI18n();
  const state = useResource(() => publicApi.helferNext(), []);
  const event = state.status === "ready" ? state.data.event : null;
  return (
    <section className="start-wrap start-helfer" aria-labelledby="start-helfer-title">
      <Icon name="heart" />
      <div>
        <p className="start-helfer__label">{t(event ? "start.helferLabel" : "start.app.helfer")}</p>
        <h2 id="start-helfer-title">{event ? event.name : t("start.helferNone")}</h2>
        <p>{event ? helferWhen(event, locale, language) : t("start.helferNoneText")}</p>
      </div>
      <ExternalLink href={event ? `${HELFER_URL}?anlass=${event.id}` : HELFER_URL} className="start-helfer__cta">{t("start.helferOpen")}</ExternalLink>
    </section>
  );
}

export function StartView({ settings, matchesState, onOpenEncount }: Readonly<{
  settings: SiteSettings;
  matchesState: ResourceState<MatchesResponse>;
  onOpenEncount: (encountId: number, year: string, type: ResultType) => void;
}>): JSX.Element {
  return (
    <div className="start">
      <Hero settings={settings} />
      <Courts />
      <div className="start-wrap start-details">
        <Interclub
          data={matchesState.status === "ready" ? matchesState.data : null}
          failed={matchesState.status === "error"}
          showMatches={settings.showMatches}
          onOpenEncount={onOpenEncount}
        />
        <Agenda />
      </div>
      <Helfer />
    </div>
  );
}
