/**
 * "Helfer eintragen" (C7g): the admin adds a person to a shift or day, as registered (signed up by phone) or
 * as done (helped without signing up). No mail goes out.
 */
import { useEffect, useRef, useState, type FormEvent, type JSX } from "react";
import { ApiError } from "../api/adminClient.js";
import { helferApi } from "../api/helferClient.js";
import { Combobox } from "../components/Combobox.js";

/** A shift (direct) or a day (collect) to add the person to; `value` is "s<id>" or "d<id>". */
export interface AddPlace { value: string; label: string }

type Found = { id: number; name: string; kind: string; team: string | null };
/** The chosen person: one found in the search, or a new external helper by name. */
type Choice = { id: number; name: string } | { id: null; name: string };

export function HelferAdd({ places, season, initialPlace, defaultStatus = "registered", onAdded, onClose }: Readonly<{
  places: AddPlace[]; season: number; initialPlace?: string; defaultStatus?: "registered" | "completed";
  onAdded: () => void; onClose?: () => void;
}>): JSX.Element {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found[]>([]);
  /** The text the current `found` answers; until it matches the field, nothing is offered as "nobody found". */
  const [answered, setAnswered] = useState("");
  const [searchError, setSearchError] = useState("");
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState<Choice | null>(null);
  const [place, setPlace] = useState(() => initialPlace ?? (places.length === 1 ? places[0]!.value : ""));
  const [status, setStatus] = useState<"registered" | "completed">(defaultStatus);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ text: string; isError: boolean } | null>(null);
  // Preselect when arriving from "Nächste Schritte" with a specific shift/day.
  useEffect(() => { if (initialPlace) setPlace(initialPlace); }, [initialPlace]);
  // Eine gelöschte Schicht oder ein gelöschter Tag ist keine Auswahl mehr.
  useEffect(() => { if (place !== "" && !places.some((p) => p.value === place)) setPlace(""); }, [places, place]);

  useEffect(() => {
    if (query.trim().length < 2 || person) {
      // Auch die Antwort vergessen: derselbe Name neu getippt darf nicht vor der Suche als "niemand gefunden" gelten.
      setFound([]);
      setAnswered("");
      setSearchError("");
      return undefined;
    }
    let current = true;
    const timer = setTimeout(() => {
      void helferApi.findPersons(query, season)
        .then((list) => { if (current) { setFound(list); setSearchError(""); setAnswered(query); } })
        .catch((e: unknown) => { if (current) { setFound([]); setSearchError(e instanceof Error ? e.message : String(e)); setAnswered(query); } });
    }, 250);
    return () => { current = false; clearTimeout(timer); };
  }, [query, person, season]);

  const typed = query.trim().replace(/\s+/g, " ");
  const settled = answered === query;
  // "Anlegen" only once the search answered this text, for a full name nobody found has, never after a failed search.
  const canCreate = settled && !searchError && typed.includes(" ") && !found.some((p) => p.name.toLowerCase() === typed.toLowerCase());
  const [notChosen, setNotChosen] = useState(false);
  const comboRef = useRef<HTMLInputElement>(null);
  const hint = (): string => {
    if (person?.id === null) return "Wird beim Eintragen als externe Person angelegt (ohne Mailadresse).";
    return "Mitglied oder Gast suchen; wer fehlt, lässt sich als externe Person anlegen.";
  };
  const options: Choice[] = [...found.map((p) => ({ id: p.id, name: p.name })), ...(canCreate ? [{ id: null, name: typed }] : [])];
  // Open only with something to show: suggestions, or the answer that there are none.
  const shown = open && !person && typed.length >= 2 && (options.length > 0 || settled);

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (busy || place === "") return;
    if (!person) {
      // A typed name is not a choice yet: say so at the field instead of doing nothing.
      setNotChosen(true);
      setOpen(true);
      comboRef.current?.focus();
      return;
    }
    setBusy(true);
    const target = place.startsWith("s") ? { shiftId: Number(place.slice(1)) } : { dayId: Number(place.slice(1)) };
    const who = person.id === null ? { newPerson: person.name } : { personId: person.id };
    const input = { ...who, status, ...target };
    try {
      try {
        await helferApi.add(input);
      } catch (error) {
        if (!(error instanceof ApiError && error.full && window.confirm(`${error.message} Trotzdem eintragen?`))) throw error;
        await helferApi.add({ ...input, overCapacity: true });
      }
      const created = person.id === null ? " (neu als externe Person angelegt)" : "";
      setOutcome({ text: `${person.name} eingetragen${status === "completed" ? " (erledigt)" : ""}${created}.`, isError: false });
      setPerson(null);
      setQuery("");
      onAdded();
    } catch (error) {
      setOutcome({ text: error instanceof Error ? error.message : String(error), isError: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="event-form helfer-add" onSubmit={(e) => void submit(e)} aria-labelledby="helfer-add-title">
      <div className="helfer-add__head event-form__wide">
        <h4 id="helfer-add-title">Helfer eintragen</h4>
        {onClose && <button type="button" className="tcw-btn" onClick={onClose}>Schliessen</button>}
      </div>
      <p className="hint">Für Anmeldungen per Telefon oder wer ohne Anmeldung geholfen hat. Es geht keine Mail raus.</p>
      <div className="combo">
        <label htmlFor="helfer-add-person">Person</label>
        <Combobox id="helfer-add" inputRef={comboRef} required placeholder="Name eingeben" invalid={notChosen}
          describedBy={notChosen ? "helfer-add-hint helfer-add-err" : "helfer-add-hint"}
          value={query} onType={(text) => { setQuery(text); setPerson(null); setNotChosen(false); setOutcome(null); }}
          options={options} optionKey={(o) => o.id ?? "new"} optionClass={(o) => (o.id === null ? "combo__new" : undefined)}
          renderOption={(o, i) => {
            if (o.id === null) return <>„{o.name}“ als externe Person anlegen</>;
            const match = found[i];
            const extra = match?.kind === "guest" ? "Extern" : match?.team;
            return <span>{o.name}{extra && <span className="hint"> · {extra}</span>}</span>;
          }}
          onChoose={(c) => { setPerson(c); setQuery(c.name); setNotChosen(false); }}
          shown={shown} setOpen={setOpen} listLabel="Personen"
          empty={settled && !searchError ? "Niemand gefunden. Für eine externe Person Vor- und Nachname eingeben." : undefined} />
        <span id="helfer-add-hint" className="hint">
          {hint()}
        </span>
        {searchError && <div className="msg msg--err" role="alert">Suche fehlgeschlagen: {searchError}</div>}
        {notChosen && <div id="helfer-add-err" className="msg msg--err" role="alert">Bitte eine Person aus der Liste wählen (oder als externe Person anlegen).</div>}
      </div>
      <label className="event-form__wide">Schicht oder Tag
        <select aria-label="Schicht oder Tag" value={place} onChange={(e) => setPlace(e.target.value)} required>
          <option value="">– wählen –</option>
          {places.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
      </label>
      <label>Status
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as "registered" | "completed")}>
          <option value="registered">eingetragen</option>
          <option value="completed">erledigt (hat schon geholfen)</option>
        </select>
      </label>
      <div className="helfer-add__actions">
        <button type="submit" className="tcw-btn tcw-btn--primary" aria-disabled={busy}>Eintragen</button>
        {outcome && !outcome.isError && <output className="msg msg--ok">{outcome.text}</output>}
        {outcome?.isError && <div className="msg msg--err" role="alert">{outcome.text}</div>}
      </div>
    </form>
  );
}
