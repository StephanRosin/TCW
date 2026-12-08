/**
 * "Helfer eintragen" (C7g): the admin adds a person to a shift or day, as registered (signed up by phone) or
 * as done (helped without signing up). No mail goes out.
 */
import { useEffect, useState, type FormEvent, type JSX, type KeyboardEvent } from "react";
import { ApiError } from "../api/adminClient.js";
import { helferApi } from "../api/helferClient.js";

/** A shift (direct) or a day (collect) to add the person to; `value` is "s<id>" or "d<id>". */
export interface AddPlace { value: string; label: string }

type Found = { id: number; name: string; kind: string };
/** The chosen person: one found in the search, or a new external helper by name. */
type Choice = { id: number; name: string } | { id: null; name: string };

export function HelferAdd({ places, onAdded }: Readonly<{ places: AddPlace[]; onAdded: () => void }>): JSX.Element {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found[]>([]);
  const [searchError, setSearchError] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [person, setPerson] = useState<Choice | null>(null);
  const [place, setPlace] = useState("");
  const [status, setStatus] = useState<"registered" | "completed">("registered");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ text: string; isError: boolean } | null>(null);

  useEffect(() => {
    if (query.trim().length < 2 || person) {
      setFound([]);
      return undefined;
    }
    let current = true;
    const timer = setTimeout(() => {
      void helferApi.findPersons(query)
        .then((list) => { if (current) { setFound(list); setSearchError(""); } })
        .catch((e: unknown) => { if (current) { setFound([]); setSearchError(e instanceof Error ? e.message : String(e)); } });
    }, 250);
    return () => { current = false; clearTimeout(timer); };
  }, [query, person]);

  const typed = query.trim().replace(/\s+/g, " ");
  // "Anlegen" only for a full name nobody found has, and never when the search failed.
  const canCreate = !searchError && typed.includes(" ") && !found.some((p) => p.name.toLowerCase() === typed.toLowerCase());
  const options: Choice[] = [...found.map((p) => ({ id: p.id, name: p.name })), ...(canCreate ? [{ id: null, name: typed }] : [])];
  const shown = open && !person && typed.length >= 2;
  const optionId = (i: number): string => `helfer-add-opt-${i}`;

  const choose = (c: Choice): void => { setPerson(c); setQuery(c.name); setOpen(false); setActive(-1); };
  const onKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      if (options.length > 0) setActive((a) => (e.key === "ArrowDown" ? (a + 1) % options.length : (a <= 0 ? options.length : a) - 1));
    } else if (e.key === "Enter" && shown && active >= 0 && options[active]) {
      e.preventDefault();
      choose(options[active]);
    } else if (e.key === "Escape") {
      setOpen(false);
      setActive(-1);
    }
  };

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (busy || !person || place === "") return;
    setBusy(true);
    const target = place.startsWith("s") ? { shiftId: Number(place.slice(1)) } : { dayId: Number(place.slice(1)) };
    const who = person.id === null ? { newPerson: person.name } : { personId: person.id };
    const input = { ...who, status, ...target };
    try {
      try {
        await helferApi.add(input);
      } catch (error) {
        if (!(error instanceof ApiError && /voll/.test(error.message) && window.confirm(`${error.message} Trotzdem eintragen?`))) throw error;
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
    <form className="event-form" onSubmit={(e) => void submit(e)} aria-labelledby="helfer-add-title">
      <h4 id="helfer-add-title">Helfer eintragen</h4>
      <p className="hint">Für Anmeldungen per Telefon oder wer ohne Anmeldung geholfen hat. Es geht keine Mail raus.</p>
      <div className="combo">
        <label htmlFor="helfer-add-person">Person</label>
        <div className="combo__field">
          <input id="helfer-add-person" type="text" role="combobox" autoComplete="off" required placeholder="Name eingeben"
            aria-autocomplete="list" aria-expanded={shown} aria-controls="helfer-add-list" aria-describedby="helfer-add-hint"
            aria-activedescendant={shown && active >= 0 ? optionId(active) : undefined}
            value={query} onKeyDown={onKey} onBlur={() => setOpen(false)}
            onChange={(e) => { setQuery(e.target.value); setPerson(null); setOpen(true); setActive(-1); }} />
          <ul id="helfer-add-list" role="listbox" aria-label="Personen" className="combo__list" hidden={!shown}>
            {options.map((o, i) => (
              // Choosing happens on mousedown, before the input's blur closes the list.
              <li key={o.id ?? "new"} id={optionId(i)} role="option" aria-selected={i === active}
                className={o.id === null ? "combo__new" : undefined} onMouseDown={(e) => { e.preventDefault(); choose(o); }}>
                {o.id === null ? <>„{o.name}“ als externe Person anlegen</> : <>{o.name}{found[i]?.kind === "guest" && <span className="hint"> (Gast)</span>}</>}
              </li>
            ))}
            {options.length === 0 && !searchError && <li role="option" aria-disabled="true" aria-selected="false" className="hint">Niemand gefunden. Für eine externe Person Vor- und Nachname eingeben.</li>}
          </ul>
        </div>
        <span id="helfer-add-hint" className="hint">
          {person?.id === null ? "Wird beim Eintragen als externe Person angelegt (ohne Mailadresse)." : "Mitglied oder Gast suchen; wer fehlt, lässt sich als externe Person anlegen."}
        </span>
        {searchError && <div className="msg msg--err" role="alert">Suche fehlgeschlagen: {searchError}</div>}
      </div>
      <label>Schicht oder Tag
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
      <button type="submit" className="tcw-btn" aria-disabled={busy || !person}>Eintragen</button>
      {outcome && !outcome.isError && <output className="msg msg--ok">{outcome.text}</output>}
      {outcome?.isError && <div className="msg msg--err" role="alert">{outcome.text}</div>}
    </form>
  );
}
