import type { JSX } from "react";
import type { AdminEvent } from "../api/helferClient.js";
import { TimeField } from "../components/TimeField.js";
import { dayLabel, minimum, period, stats, templateError, validLink, type EventPlan, type Problem } from "./eventPlan.js";
import { Icon, type SymbolName } from "./WizardIcon.js";

interface Fields { plan: EventPlan; update: (patch: Partial<EventPlan>) => void }

function Choice({ title, text, icon, active, select, disabled }: Readonly<{
  title: string; text: string; icon: SymbolName; active: boolean; select: () => void; disabled?: boolean;
}>): JSX.Element {
  return (
    <button type="button" className="choice" aria-pressed={active} disabled={disabled} onClick={select}>
      <span className="pic"><Icon name={icon} /></span>
      <span><b>{title}</b><small>{text}</small></span>
      <span className="radio">{active && <Icon name="check" />}</span>
    </button>
  );
}

export function TemplateStep({ sources, selected, choose, plan }: Readonly<{
  sources: AdminEvent[]; selected: number | null; choose: (id: number | null) => void; plan: EventPlan;
}>): JSX.Element {
  const warning = templateError(plan);
  return (
    <>
      <h2>Wie möchtest du starten?</h2>
      <div className="choice-grid">
        <Choice title="Vorlage übernehmen" text="Tage und Schichten eines früheren Anlasses anpassen." icon="copy"
          active={selected !== null} select={() => choose(selected ?? sources[0]?.id ?? null)} disabled={!sources.length} />
        <Choice title="Leer beginnen" text="Einen neuen Anlass Schritt für Schritt planen." icon="plus"
          active={selected === null} select={() => choose(null)} />
      </div>
      {selected === null ? (
        <div className="blank"><h3>Neuer Anlass für {plan.season}</h3>
          <p className="note"><Icon name="info" />Im nächsten Schritt legst du Name, Punkte und Anmeldemodus fest.</p>
        </div>
      ) : <>
        <div className="example">
          <div className="image"><img src="/anlage.jpg" alt="" /></div>
          <div className="info">
            <label className="eyebrow" htmlFor="event-template">Vorlage</label>
            <select id="event-template" value={selected} onChange={(e) => choose(Number(e.target.value))}>
              {sources.map((event) => <option key={event.id} value={event.id}>{event.name}{!event.name.includes(String(event.season)) && ` · ${event.season}`}</option>)}
            </select>
            <p className="row"><Icon name="calendar" />{period(plan.days)}</p>
            <div className="stats">{stats(plan.days).join(" · ")}</div>
          </div>
        </div>
        <div className="note"><Icon name="info" />{warning || `Die Wochentage bleiben erhalten. Bitte die Daten für ${plan.season} prüfen. Anmeldungen werden nicht übernommen.`}</div>
      </>}
    </>
  );
}

export function Basics({ plan, update }: Readonly<Fields>): JSX.Element {
  return (
    <>
      <h2>Grunddaten</h2>
      <div className="fields-grid basics">
        <label className="field">Name des Anlasses
          <input maxLength={120} required placeholder={`z. B. Opening ${plan.season}`} value={plan.name} onChange={(e) => update({ name: e.target.value })} />
        </label>
        <label className="field">Punkte
          <input type="number" min={0} max={20} step={0.5} required value={Number.isNaN(plan.points) ? "" : plan.points} onChange={(e) => update({ points: e.target.valueAsNumber })} />
        </label>
        <label className="field full">Beschreibung
          <textarea rows={2} maxLength={2000} value={plan.description} onChange={(e) => update({ description: e.target.value })} />
        </label>
      </div>
      <p className="legend">Wie melden sich die Helfer an?</p>
      <div className="choice-grid">
        <Choice title="Feste Schichten" icon="list" active={plan.mode === "direct"} select={() => update({ mode: "direct" })}
          text="Helfer wählen ihre Schicht selbst. Ideal für Opening oder Clubfest." />
        <Choice title="Verfügbarkeit" icon="clock" active={plan.mode === "collect"} select={() => update({ mode: "collect" })}
          text="Helfer melden ihre Zeit. Du teilst die Schichten später ein." />
      </div>
      {plan.mode === "direct" && plan.days.some((d) => d.windows.length || d.need !== null) &&
        <p className="note">Bei festen Schichten entfallen Zeitfenster und Tagesbedarf.</p>}
    </>
  );
}

export function Settings({ plan, update }: Readonly<Fields>): JSX.Element {
  return (
    <>
      <h2>Einstellungen</h2>
      <div className="fields-grid">
        <label className="field full">Ort<input maxLength={120} value={plan.location} onChange={(e) => update({ location: e.target.value })} /></label>
        <label className="field">Abmeldefrist in Stunden
          <input type="number" min={0} max={720} value={Number.isNaN(plan.cancelCutoffHours) ? "" : plan.cancelCutoffHours}
            onChange={(e) => update({ cancelCutoffHours: e.target.valueAsNumber })} />
          <small>Vor Beginn des Einsatzes</small>
        </label>
        <label className="field">Link zur Vereinsseite (optional)
          <input type="url" maxLength={500} placeholder="https://www.tcwaidberg.ch/…" value={plan.link} onChange={(e) => update({ link: e.target.value })} />
        </label>
        <label className="field">Anmeldeschluss (optional)
          <input type="date" value={plan.closeDay} onChange={(e) => update({ closeDay: e.target.value })} />
        </label>
        <div className="field">Uhrzeit
          <TimeField label="Anmeldeschluss" value={plan.closeTime} disabled={!plan.closeDay} onChange={(closeTime) => update({ closeTime })} />
        </div>
        <small className="full">Ohne Anmeldeschluss bleibt die Anmeldung bis zum Einsatz offen.</small>
      </div>
    </>
  );
}

export function Preview({ plan, issues, edit }: Readonly<{
  plan: EventPlan; issues: Problem[]; edit: (p: Problem) => void;
}>): JSX.Element {
  const collect = plan.mode === "collect";
  const rows = stats(plan.days);
  if (collect) rows.push(`Geplanter Bedarf · ${plan.days.reduce((n, d) => n + (d.need ?? minimum(d)), 0)} Einsätze`);
  const check = (step: number, text: string): JSX.Element => (
    <button key={text} type="button" className="check" onClick={() => edit({ step, message: "" })}>
      <Icon name="ok" />{text}<Icon name="edit" />
    </button>
  );
  return (
    <>
      <h2>Prüfen und veröffentlichen</h2>
      <div className="preview">
        <div>
          <p className="eyebrow">Mitgliederansicht</p>
          <div className="member">
            <div className="image"><img src="/anlage.jpg" alt="" /></div>
            <div className="info">
              <h3>{plan.name}</h3><b>{period(plan.days)}</b>
              <small>{plan.location && `${plan.location} · `}{plan.points} {plan.points === 1 ? "Punkt" : "Punkte"}</small>
              <p>{plan.description}</p>
              {plan.link && validLink(plan.link) && <a href={plan.link} target="_blank" rel="noopener noreferrer">Mehr zum Anlass ↗</a>}
              <details>
                <summary>{collect ? "Verfügbarkeit melden" : "Schicht wählen"}</summary>
                {plan.days.map((day) => <div key={day.day}>
                  <b>{dayLabel(day.day)}</b>{collect && <small>Ganzer Tag</small>}
                  {(collect ? day.windows : day.shifts).map((s, i) => <small key={i}>
                    {s.label} · {s.starts}–{s.ends}{"max" in s && ` · ${s.max} Plätze`}
                  </small>)}
                </div>)}
              </details>
            </div>
          </div>
        </div>
        <div>
          <h3>{issues.length ? "Bitte noch prüfen" : "Bereit für die Freigabe"}</h3>
          {issues.map((p) => <button key={p.message} type="button" className="check bad" onClick={() => edit(p)}>
            <Icon name="warn" />{p.message}<Icon name="edit" /></button>)}
          {check(1, collect ? "Verfügbarkeit" : "Feste Schichten")}
          {!issues.some((p) => p.step === 2) && rows.map((text) => check(2, text))}
          {check(3, plan.closeDay ? `Anmeldung bis ${dayLabel(plan.closeDay)} · ${plan.closeTime}` : "Kein Anmeldeschluss")}
          {check(3, `Abmeldefrist · ${plan.cancelCutoffHours} Stunden`)}
        </div>
      </div>
    </>
  );
}
