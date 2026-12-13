import { useEffect, useState, type JSX } from "react";
import { toErrorMessage } from "@tcw/shared";
import { helferApi, type AdminEvent, type EventRegistration } from "../api/helferClient.js";
import { LoadError } from "../components/Status.js";
import { useAsync } from "../useAsync.js";
import { dayLabel, period } from "./eventPlan.js";
import "./attendance.css";

const BASE = "#helfer/praesenz";
export const presenceLink = (season: number, id?: number): string => `${BASE}/${season}${id ? "/" + id : ""}`;
const outcomes = [
  ["completed", "Erledigt"], ["not_needed", "Nicht gebraucht"], ["no_show", "Nicht erschienen"],
] as const;
const today = (): string => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Zurich" });

export function HelferAttendance({ hash, editable }: Readonly<{ hash: string; editable: boolean }>): JSX.Element {
  const seasons = useAsync(helferApi.seasons);
  const [, , year, eventId] = hash.split("/");
  const season = year ? Number(year) : seasons.data?.find((s) => s.current)?.year;
  useEffect(() => { window.scrollTo(0, 0); }, [hash]);
  return (
    <main className="presence">
      <header>
        <img src="/logo-tcw.png" alt="TC Waidberg" width="38" height="38" />
        <h1>Präsenz</h1>
        <a href="#helfer">Zum Admin</a>
      </header>
      {seasons.error && <LoadError text={seasons.error} onRetry={seasons.reload} />}
      {seasons.loading && <p>Lädt …</p>}
      {season && !seasons.loading && (
        <>
          {!eventId && <label className="presence-season">Saison
            <select value={season} onChange={(e) => { window.location.hash = presenceLink(Number(e.target.value)); }}>
              {seasons.data?.map(({ year }) => <option key={year}>{year}</option>)}
            </select>
          </label>}
          <Season key={season} season={season} eventId={Number(eventId)} editable={editable} />
        </>
      )}
    </main>
  );
}

function Season({ season, eventId, editable }: Readonly<{ season: number; eventId: number; editable: boolean }>): JSX.Element {
  const events = useAsync(() => helferApi.events(season));
  if (events.error) return <LoadError text={events.error} onRetry={events.reload} />;
  if (!events.data) return <p>Anlässe werden geladen …</p>;
  const event = events.data.find((e) => e.id === eventId);
  if (event) return <AttendanceList key={eventId} event={event} editable={editable} />;
  const now = today();
  const list = [...events.data].filter((e) => e.days.length).sort((a, b) =>
    Number(b.days.some((d) => d.day === now)) - Number(a.days.some((d) => d.day === now)) ||
    a.days[0]!.day.localeCompare(b.days[0]!.day));
  return (
    <>
      <h2>Anlass wählen</h2>
      {eventId > 0 && <p role="alert">Diesen Anlass gibt es in der gewählten Saison nicht.</p>}
      {!list.length && <p>Keine Anlässe mit Einsatztagen.</p>}
      {list.map((e) => (
        <a className="presence-event" key={e.id} href={presenceLink(season, e.id)}>
          <span><b>{e.name}</b><small>{period(e.days)}{!e.visible && " · Verborgen"}</small></span>
          <span>{e.days.some((d) => d.day === now) && "Heute "}›</span>
        </a>
      ))}
    </>
  );
}

function AttendanceList({ event, editable }: Readonly<{ event: AdminEvent; editable: boolean }>): JSX.Element {
  const data = useAsync(() => helferApi.registrations(event.id));
  const [day, setDay] = useState(event.days.find((d) => d.day === today())?.day ?? "");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<number[]>([]);
  const [changes, setChanges] = useState<Record<number, string>>({});
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [notice, setNotice] = useState("");
  const busy = pending.length > 0;
  const rows = (data.data ?? []).filter((r) => !day || r.day === day)
    .map((r) => ({ ...r, status: changes[r.id] ?? r.status }))
    .filter((r) => r.status === "registered" || outcomes.some(([key]) => key === r.status))
    .sort((a, b) => a.name.localeCompare(b.name, "de-CH") || a.day.localeCompare(b.day));
  const left = rows.filter((r) => r.status === "registered").length;
  const filtered = rows.filter((r) => (!open || r.status === "registered") &&
    [r.name, r.shift, r.task, r.team].join(" ").toLowerCase().includes(query.trim().toLowerCase()));

  async function mark(row: EventRegistration, target: string, label: string): Promise<void> {
    if (!editable || pending.includes(row.id)) return;
    const next = target === row.status ? "registered" : target;
    setPending((values) => [...values, row.id]);
    setErrors((e) => ({ ...e, [row.id]: "" }));
    try {
      const [result] = await helferApi.setStatus([row.id], next);
      if (!result?.ok) throw new Error(result?.error ?? "Speichern nicht bestätigt.");
      setChanges((values) => ({ ...values, [row.id]: result.status }));
      setNotice(`${row.name} · ${next === "registered" ? "Zurückgesetzt" : label} gespeichert`);
    } catch (error) {
      setErrors((e) => ({ ...e, [row.id]: toErrorMessage(error) }));
    } finally {
      setPending((values) => values.filter((id) => id !== row.id));
    }
  }
  return (
    <>
      <div className="presence-event-head">
        <a href={presenceLink(event.season)}>← Anlässe</a>
        <button type="button" disabled={busy || data.loading} onClick={() => {
          setChanges({}); setErrors({}); setNotice(""); data.reload();
        }}>Aktualisieren</button>
      </div>
      <h2>{event.name}</h2>
      {event.days.length > 1 ? (
        <select aria-label="Einsatztag" value={day} onChange={(e) => { setDay(e.target.value); setNotice(""); }}>
          <option value="">Alle Einsatztage</option>
          {event.days.map((d) => <option key={d.id} value={d.day}>{dayLabel(d.day)}</option>)}
        </select>
      ) : <p>{period(event.days)}</p>}
      <div className="presence-tools">
        <input type="search" aria-label="Name oder Schicht suchen" placeholder="Name oder Schicht suchen" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button type="button" aria-pressed={open} onClick={() => setOpen(!open)}>Offen · {left}</button>
        <small role="status">{busy ? "Speichert …" : notice || `${rows.length - left} von ${rows.length} geprüft`}</small>
      </div>
      {data.error && <LoadError text={data.error} onRetry={data.reload} />}
      {data.loading && <p>Lädt …</p>}
      {!data.error && !data.loading && <>
        {!editable && <p>Nur Lesezugriff</p>}
        {!filtered.length && <p>{open && !left ? "Alle Einsätze geprüft." : "Keine passenden Einsätze."}</p>}
        {filtered.map((r) => (
          <section className="presence-row" key={r.id} aria-label={r.name} aria-busy={pending.includes(r.id)}>
            <div>
              <h3>{r.name}</h3>
              <small>{[dayLabel(r.day), r.shift ?? r.availability, r.task, r.team].filter(Boolean).join(" · ")}</small>
            </div>
            <div className="presence-options">
              {outcomes.map(([key, label]) => (
                <button type="button" key={key} disabled={!editable || pending.includes(r.id)} aria-pressed={r.status === key}
                  onClick={() => void mark(r, key, label)} data-outcome={key}>
                  {key === "completed" && <span aria-hidden="true">{r.status === key ? "✓" : ""}</span>}{label}
                </button>
              ))}
            </div>
            {errors[r.id] && <p role="alert" className="msg msg--err">{errors[r.id]}</p>}
          </section>
        ))}
        {editable && <small className="presence-help">Antippen speichert sofort. Erneut antippen setzt den Einsatz zurück. «Erledigt» und «Nicht gebraucht» zählen für die Helferpunkte.</small>}
      </>}
    </>
  );
}
