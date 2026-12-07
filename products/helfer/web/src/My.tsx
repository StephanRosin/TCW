import { useEffect, useState, type JSX } from "react";
import { api, type MemberRegistration } from "./api.js";
import { dateText, pointsLabel, STATUS_TEXT } from "./format.js";
import { ThemeSwitch } from "./ThemeSwitch.js";
import { ConfirmButton, Message } from "./ui.js";

type Data = Awaited<ReturnType<typeof api.my>>;

/** The shift, or in collect mode the reported time until the plan is published. */
function when(r: MemberRegistration): string {
  if (r.shift) return `${r.shift.label}, ${r.shift.starts}–${r.shift.ends}`;
  return r.availability ? `${r.availability}, Einteilung folgt` : "Einteilung folgt";
}

export function Registration({ r, who, action, index }: Readonly<{ r: MemberRegistration; who?: string; action?: JSX.Element; index?: number }>): JSX.Element {
  return (
    <li className={`reg reg--${r.status}`} style={index === undefined ? undefined : { ["--i" as string]: index }}>
      <div className="reg__main">
        <span className="reg__event">{r.event}</span>
        <span className="reg__when">{dateText(r.day)} · {when(r)}</span>
        {who && <span className="reg__who">{who}</span>}
      </div>
      <span className={`badge badge--${r.status}`}>
        {r.status === "waitlisted" && r.waitlistPosition ? `Reserve, Platz ${r.waitlistPosition}` : STATUS_TEXT[r.status] ?? r.status}
      </span>
      {action}
    </li>
  );
}

/** "Meine Einsätze": only on a device that knows the person. */
export function My({ onForget }: Readonly<{ onForget: () => void }>): JSX.Element {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = (): void => void api.my().then(setData, () => setError("Die Einsätze konnten nicht geladen werden."));
  useEffect(load, []);

  if (error) return <Message kind="error">{error}</Message>;
  if (!data) return <div className="skeleton" aria-busy="true" />;
  if (data.persons.length === 0) {
    return (
      <div className="empty">
        <p>Dieses Gerät kennt dich noch nicht.</p>
        <p>Melde dich für einen Einsatz an und wähle „Dieses Gerät merken“. Mit dem Link aus der Mail erkennt dich das Gerät danach. Mit dem Link in deiner Bestätigungsmail kannst du dich auch ohne das abmelden.</p>
        <ThemeSwitch />
      </div>
    );
  }
  const name = (id: number): string | undefined => (data.persons.length > 1 ? data.persons.find((p) => p.id === id)?.label : undefined);
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Zurich" });
  const upcoming = data.registrations.filter((r) => r.day >= today && (r.status === "registered" || r.status === "waitlisted"));
  const done = data.registrations.filter((r) => !upcoming.includes(r));
  return (
    <>
      <section>
        <h2 className="section-title">Kommende Einsätze</h2>
        {upcoming.length === 0 ? <p className="empty">Keine. Schau bei den Events, wo es dich braucht.</p> : (
          <ul className="regs is-entering">
            {upcoming.map((r, i) => (
                <Registration key={r.id} index={i} r={r} who={name(r.personId)} action={r.cancellable
                  ? <ConfirmButton label={r.status === "waitlisted" ? "Von der Reserve nehmen" : "Austragen"} confirm="Ja, austragen" danger
                      onConfirm={async () => { await api.cancel(r.id); load(); }} />
                  : <span className="hint">Austragen nicht mehr möglich. Bitte beim Vorstand melden.</span>} />
            ))}
          </ul>
        )}
      </section>
      {done.length > 0 && (
        <section>
          <h2 className="section-title">Diese Saison</h2>
          <ul className="regs">{done.map((r) => <Registration key={r.id} r={r} who={name(r.personId)} />)}</ul>
        </section>
      )}
      <section className="panel">
        <h2 className="section-title">Bestätigte Punkte</h2>
        {data.points.map((p) => (
          <p key={p.personId} className="points-line"><span>{data.persons.find((x) => x.id === p.personId)?.label}</span> <strong className="num">{pointsLabel(p.points)}</strong></p>
        ))}
      </section>
      <section className="panel">
        <h2 className="section-title">Dieses Gerät</h2>
        <p>Dieses Gerät kennt dich als {data.persons.map((p) => p.label).join(" und ")}</p>
        <ConfirmButton label="Dieses Gerät vergessen" confirm="Ja, vergessen" onConfirm={async () => { await api.forget(); onForget(); }} />
        <div className="theme-row"><span>Darstellung</span> <ThemeSwitch /></div>
      </section>
    </>
  );
}
