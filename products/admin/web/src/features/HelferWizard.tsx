import { Fragment, useEffect, useRef, useState, type JSX } from "react";
import { toErrorMessage } from "@tcw/shared";
import { helferApi, type AdminEvent } from "../api/helferClient.js";
import { useAsync } from "../useAsync.js";
import { blankPlan, dateRange, fromTemplate, planPayload, problems, redate, templateError, type EventPlan, type Problem } from "./eventPlan.js";
import { Icon } from "./WizardIcon.js";
import { WizardPlan } from "./WizardPlan.js";
import { Basics, Preview, Settings, TemplateStep } from "./WizardSteps.js";
import "./wizard.css";

const STEPS = ["Vorlage", "Grunddaten", "Einsatzplan", "Einstellungen", "Vorschau"];
interface Props { season: number; onCreated: (id: number, message: string) => void; onCancel: () => void }

export function HelferWizard({ season, onCreated, onCancel }: Readonly<Props>): JSX.Element {
  const ref = useRef<HTMLDialogElement>(null);
  const sources = useAsync(async () => {
    const seasons = await helferApi.seasons();
    const lists = await Promise.all(seasons.filter((s) => s.year <= season).map((s) => helferApi.events(s.year)));
    return lists.flat().sort((a, b) => Number(a.season === season) - Number(b.season === season) ||
      b.season - a.season || a.name.localeCompare(b.name, "de"));
  });
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} className="hw" aria-labelledby="hw-title" onCancel={(e) => {
      e.preventDefault();
      ref.current?.querySelector<HTMLButtonElement>(".hw-close")?.click();
    }}>
      {sources.loading ? <div className="loading">Vorlagen werden geladen … <button type="button" className="hw-close" onClick={onCancel}>Abbrechen</button></div> :
        <Editor season={season} sources={sources.data ?? []} failed={!!sources.error} onCreated={onCreated} onCancel={onCancel} />}
    </dialog>
  );
}

function Editor({ season, sources, failed, onCreated, onCancel }: Readonly<Props & { sources: AdminEvent[]; failed: boolean }>): JSX.Element {
  // Imported historical events may contain attendance only. Prefer a reusable schedule.
  const initial = sources.find((s) => s.days.some((day) => day.shifts.length || day.windows.length || day.need));
  const taken = (name: string): boolean => sources.some((s) => s.season === season && s.name.toLowerCase() === name.trim().toLowerCase());
  const prepare = (source?: AdminEvent): EventPlan => {
    if (!source) return blankPlan(season);
    const draft = fromTemplate(source, season);
    if (taken(draft.name)) draft.name = `${draft.name.slice(0, 112)} (Kopie)`;
    return draft;
  };
  const [selected, setSelected] = useState<number | null>(initial?.id ?? null);
  const [plan, setPlan] = useState(() => prepare(initial));
  const [step, setStep] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [index, setIndex] = useState(0);
  const [copying, setCopying] = useState(false);
  const [windows, setWindows] = useState(false);
  const [dates, setDates] = useState<[string, string] | null>(null);
  const content = useRef<HTMLDivElement>(null);
  const check = (value: EventPlan): Problem[] => {
    const result = problems(value);
    if (taken(value.name)) result.unshift({ step: 1, message: `Diesen Namen gibt es in ${season} bereits. Bitte ändere den Namen.` });
    return result;
  };
  const issues = check(plan);
  const start = dates?.[0] ?? plan.days[0]?.day ?? "";
  const end = dates?.[1] ?? plan.days.at(-1)?.day ?? "";

  useEffect(() => {
    const area = content.current!;
    area.scrollTop = 0;
    area.focus({ preventScroll: true });
  }, [step]);

  const update = (patch: Partial<EventPlan>): void => {
    setError("");
    setDirty(true);
    if (patch.mode) setWindows(false);
    setPlan((p) => ({ ...p, ...patch }));
  };
  const choose = (id: number | null): void => {
    if (selected === id || (dirty && !window.confirm("Vorlage wechseln und bisherige Eingaben verwerfen?"))) return;
    const source = sources.find((e) => e.id === id);
    setPlan(prepare(source));
    setSelected(id);
    setDirty(false);
    setDates(null);
    setWindows(false);
    setIndex(0);
    setError("");
  };
  const edit = (problem: Problem): void => {
    setStep(problem.step);
    setIndex(problem.index ?? 0);
    setWindows(!!problem.windows);
    setError(problem.message);
  };
  const applyDates = (): EventPlan | undefined => {
    if (!dates && plan.days.length) return plan;
    const range = dateRange(start, end || start, season);
    if (!range.length) {
      setError(`Wähle ein gültiges Datum oder einen Zeitraum in der Saison ${season}.`);
      return undefined;
    }
    if (plan.days.some((day) => !range.includes(day.day))) {
      const action = range.length === plan.days.length ? "Die Schichten verschieben sich mit den Tagen." : "Tage ausserhalb der Auswahl und ihre Planung entfallen.";
      if (!window.confirm(`${action} Neue Daten übernehmen?`)) return undefined;
    }
    const days = redate(plan.days, range);
    update({ days });
    setIndex(0);
    setDates(null);
    return { ...plan, days };
  };
  const go = (to: number): void => {
    setError("");
    if (to > step) {
      if (step === 0 && templateError(plan)) return setError(templateError(plan));
      const current = step === 2 ? applyDates() : plan;
      if (!current) return;
      const problem = check(current).find((p) => p.step === step && !p.draftOK);
      if (problem) return edit(problem);
    }
    setStep(to);
  };
  const save = async (visible: boolean): Promise<void> => {
    if (busy) return;
    if (dates && step !== 2) return edit({ step: 2, message: "Bitte die geänderten Daten zuerst übernehmen." });
    const current = dates ? applyDates() : plan;
    if (!current) return;
    const problem = check(current).find((p) => visible || !p.draftOK);
    if (problem) return edit(problem);
    if (visible && !window.confirm(`„${current.name}“ für Mitglieder sichtbar schalten?`)) return;
    setBusy(true);
    setError("");
    try {
      const { id } = await helferApi.createPlan(planPayload(current, visible));
      onCreated(id, visible ? "Anlass veröffentlicht." : "Entwurf gespeichert. Der Anlass bleibt verborgen.");
    } catch (err) {
      setError(toErrorMessage(err));
      setBusy(false);
    }
  };
  const last = step === STEPS.length - 1;
  const close = (): void => {
    if (!busy && (!dirty || window.confirm("Anlass schliessen und ungespeicherte Eingaben verwerfen?"))) onCancel();
  };
  return (
    <>
      <header className="row spread">
        <div className="row"><img className="logo" src="/logo-tcw.png" alt="TC Waidberg" />
          <h2 id="hw-title">Neuer Anlass</h2><span className="season">Saison {season}</span></div>
        <button type="button" className="icon hw-close" disabled={busy} aria-label="Schliessen" onClick={close}><Icon name="x" /></button>
      </header>
      <nav className="steps" aria-label="Fortschritt">
        {STEPS.map((name, i) => <Fragment key={name}>
          {i > 0 && <span className="line" />}
          <button type="button" className={i < step ? "done" : ""} aria-current={step === i ? "step" : undefined}
            disabled={busy || copying || i >= step} onClick={() => go(i)}>
            <i>{i < step ? <Icon name="check" /> : i + 1}</i>{name}
          </button>
        </Fragment>)}
      </nav>
      <div ref={content} className="scroll" tabIndex={-1} inert={busy}>
        <div className="content enter" key={step}>
          {step === 0 && <>
            {failed && <p role="alert">Vorlagen konnten nicht geladen werden. Du kannst leer beginnen.</p>}
            <TemplateStep sources={sources} selected={selected} choose={choose} plan={plan} />
          </>}
          {step === 1 && <Basics plan={plan} update={update} />}
          {step === 2 && <WizardPlan copying={copying} setCopying={setCopying} plan={plan} setDays={(days) => update({ days })} start={start} end={end}
            setDates={(a, b) => { setDates([a, b]); setDirty(true); setError(""); }} apply={applyDates}
            index={index} select={setIndex} windows={windows} setWindows={setWindows} />}
          {step === 3 && <Settings plan={plan} update={update} />}
          {last && <Preview plan={plan} issues={issues} edit={edit} />}
        </div>
      </div>
      {error && <div className="error" role="alert">{error}</div>}
      <footer className="row spread" inert={copying}>
        {step === 0 ? <button type="button" className="save" onClick={close}>Abbrechen</button> :
          <button type="button" className="save" disabled={busy} onClick={() => void save(false)}><Icon name="save" />Entwurf speichern</button>}
        <div className="row">
          {step > 0 && <button type="button" className="outline back" aria-label="Zurück" disabled={busy} onClick={() => go(step - 1)}>
            <Icon name="back" /><span>Zurück</span></button>}
          {last ? <button type="button" className="primary" disabled={busy || !!issues.length} onClick={() => void save(true)}>Veröffentlichen</button>
            : <button type="button" className="primary" disabled={busy} onClick={() => go(step + 1)}>Weiter<Icon name="next" /></button>}
        </div>
      </footer>
    </>
  );
}
