/**
 * "Helfer eintragen" (C7g): the admin adds a person to a shift or day, as registered (signed up by phone) or
 * as done (helped without signing up). No mail goes out.
 */
import { useEffect, useState, type FormEvent, type JSX } from "react";
import { ApiError } from "../api/adminClient.js";
import { helferApi } from "../api/helferClient.js";

/** A shift (direct) or a day (collect) to add the person to; `value` is "s<id>" or "d<id>". */
export interface AddPlace { value: string; label: string }

export function HelferAdd({ places, onAdded }: Readonly<{ places: AddPlace[]; onAdded: () => void }>): JSX.Element {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ id: number; name: string; kind: string }[]>([]);
  const [person, setPerson] = useState("");
  const [place, setPlace] = useState("");
  const [status, setStatus] = useState<"registered" | "completed">("registered");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ text: string; isError: boolean } | null>(null);

  useEffect(() => {
    if (query.trim().length < 2) {
      setFound([]);
      return undefined;
    }
    let current = true;
    const timer = setTimeout(() => {
      void helferApi.findPersons(query).then((list) => { if (current) setFound(list); }).catch(() => { if (current) setFound([]); });
    }, 250);
    return () => { current = false; clearTimeout(timer); };
  }, [query]);

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (busy || person === "" || place === "") return;
    setBusy(true);
    const target = place.startsWith("s") ? { shiftId: Number(place.slice(1)) } : { dayId: Number(place.slice(1)) };
    const input = { personId: Number(person), status, ...target };
    const name = found.find((p) => p.id === Number(person))?.name ?? "";
    try {
      try {
        await helferApi.add(input);
      } catch (error) {
        if (!(error instanceof ApiError && /voll/.test(error.message) && window.confirm(`${error.message} Trotzdem eintragen?`))) throw error;
        await helferApi.add({ ...input, overCapacity: true });
      }
      setOutcome({ text: `${name} eingetragen${status === "completed" ? " (erledigt)" : ""}.`, isError: false });
      setPerson("");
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
      <label>Person suchen <input type="search" aria-label="Person suchen" value={query} onChange={(e) => { setQuery(e.target.value); setPerson(""); }} /></label>
      <label>Person
        <select aria-label="Person" value={person} onChange={(e) => setPerson(e.target.value)} required>
          <option value="">{query.trim().length < 2 ? "– erst Namen eingeben –" : `– ${found.length} gefunden –`}</option>
          {found.map((p) => <option key={p.id} value={p.id}>{p.name}{p.kind === "guest" ? " (Gast)" : ""}</option>)}
        </select>
      </label>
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
      <button type="submit" className="tcw-btn" aria-disabled={busy}>Eintragen</button>
      {outcome && !outcome.isError && <output className="msg msg--ok">{outcome.text}</output>}
      {outcome?.isError && <div className="msg msg--err" role="alert">{outcome.text}</div>}
    </form>
  );
}
