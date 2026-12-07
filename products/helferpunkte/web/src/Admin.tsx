import { useEffect, useMemo, useState } from "react";
import { teamZiel, type HelferDaten, type HelferEvent, type HelferPerson, type HelferTeam } from "@tcw/shared";
import { api, zahl } from "./api";
import { ThemaSchalter } from "./ThemaSchalter";

type Reiter = "einsaetze" | "punkte";
const OEFFENTLICHE_SEITE = "https://tcwhelfer.sterostxc.ch";
const KEIN_TEAM = "";
const FILTER_ALLE = "alle";
const FILTER_IC = "ic";
const FILTER_VERLOREN = "verloren";

function passtZumFilter(person: HelferPerson, filter: string): boolean {
  if (filter === FILTER_ALLE) return true;
  if (filter === FILTER_IC) return person.teamId !== null;
  if (filter === FILTER_VERLOREN) return person.teamVerloren;
  return String(person.teamId ?? KEIN_TEAM) === filter;
}

export function Admin() {
  const [daten, setDaten] = useState<HelferDaten | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [reiter, setReiter] = useState<Reiter>("einsaetze");

  const laden = () => api<HelferDaten>("/api/admin/daten").then(setDaten, (e: Error) => setFehler(e.message));
  useEffect(() => {
    void laden();
  }, []);

  return (
    <div className="admin">
      <header className="admin-kopf">
        <img src="/logo-tcw.png" alt="" className="admin-logo" />
        <h1>Helfereinsätze {daten?.saison}</h1>
        <nav className="reiter" aria-label="Bereiche">
          <button className="tcw-tab" aria-pressed={reiter === "einsaetze"} onClick={() => setReiter("einsaetze")}>
            Personen und Einsätze
          </button>
          <button className="tcw-tab" aria-pressed={reiter === "punkte"} onClick={() => setReiter("punkte")}>
            Punkte, Teams und Ziele
          </button>
        </nav>
        <a className="admin-link" href={OEFFENTLICHE_SEITE} target="_blank" rel="noreferrer">
          Zur öffentlichen Seite ↗
        </a>
        <ThemaSchalter />
      </header>
      <main className="admin-inhalt">
        {fehler && <p className="hinweis hinweis-fehler">Daten konnten nicht geladen werden: {fehler}</p>}
        {daten && reiter === "einsaetze" && <Einsaetze daten={daten} neuLaden={laden} />}
        {daten && reiter === "punkte" && <Konfiguration daten={daten} gespeichert={setDaten} />}
      </main>
    </div>
  );
}

/* ---------- Personen und Einsätze ---------- */

function punkteVon(person: HelferPerson, events: HelferEvent[]): number {
  return events.filter((e) => person.eventIds.includes(e.id)).reduce((s, e) => s + e.punkte, 0);
}

function Einsaetze({ daten, neuLaden }: Readonly<{ daten: HelferDaten; neuLaden: () => Promise<void> }>) {
  const [suche, setSuche] = useState("");
  const [teamFilter, setTeamFilter] = useState(FILTER_ALLE);
  const sichtbar = useMemo(() => {
    const begriff = suche.trim().toLowerCase();
    return daten.personen.filter(
      (p) => passtZumFilter(p, teamFilter) && (!begriff || `${p.vorname} ${p.nachname}`.toLowerCase().includes(begriff)),
    );
  }, [daten.personen, suche, teamFilter]);

  return (
    <>
      <Abgleich daten={daten} neuLaden={neuLaden} />
      <NeuePerson angelegt={neuLaden} />
      <div className="filter">
        <label>
          <span>Suchen</span>
          <input type="search" value={suche} onChange={(e) => setSuche(e.target.value)} placeholder="Name" />
        </label>
        <label>
          <span>Anzeigen</span>
          <select value={teamFilter} onChange={(e) => setTeamFilter(e.target.value)}>
            <option value={FILTER_ALLE}>Alle Personen</option>
            <option value={FILTER_IC}>Alle IC-Spieler</option>
            {daten.teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.captain ? `${t.name} (Captain ${t.captain})` : t.name}
              </option>
            ))}
            <option value={KEIN_TEAM}>Ohne IC-Team</option>
            <option value={FILTER_VERLOREN}>Nicht mehr im Team</option>
          </select>
        </label>
        <p className="leise">
          {sichtbar.length} von {daten.personen.length} Personen. Haken speichern sofort.
        </p>
      </div>
      <div className="raster-rahmen">
        <table className="tabelle raster">
          <thead>
            <tr>
              <th className="ecke">Name</th>
              <th>Team</th>
              {daten.events.map((e) => (
                <th key={e.id} className="event-kopf" title={`${e.name} ${e.datum}`}>
                  <span>{e.name}</span>
                  <small>{zahl(e.punkte)} P.</small>
                </th>
              ))}
              <th className="zahl">Pkt.</th>
              <th>
                <span className="sr">Löschen</span>
              </th>
            </tr>
            <tr className="summen">
              <th className="ecke">Helfer je Event</th>
              <th />
              {daten.events.map((e) => (
                <th key={e.id} className="zahl-mitte">
                  {sichtbar.filter((p) => p.eventIds.includes(e.id)).length}
                </th>
              ))}
              <th />
              <th />
            </tr>
          </thead>
          <tbody>
            {sichtbar.map((person) => (
              // Der Schlüssel enthält den Stand: nach einem Abgleich oder Neuladen startet die Zeile mit den neuen Daten.
              <PersonZeile
                key={`${person.id}-${person.teamId}-${person.teamVerloren}-${person.nachname}-${person.vorname}-${person.eventIds.join(".")}`}
                person={person}
                events={daten.events}
                teams={daten.teams}
                geloescht={neuLaden}
              />
            ))}
          </tbody>
        </table>
        {sichtbar.length === 0 && <p className="leer">Keine Person passt zu Suche und Filter.</p>}
      </div>
    </>
  );
}

type ZeilenStatus = { art: "ruhig" } | { art: "speichert" } | { art: "gespeichert" } | { art: "fehler"; text: string };

function PersonZeile(props: Readonly<{ person: HelferPerson; events: HelferEvent[]; teams: HelferTeam[]; geloescht: () => Promise<void> }>) {
  const [person, setPerson] = useState(props.person);
  const [status, setStatus] = useState<ZeilenStatus>({ art: "ruhig" });
  const [loeschenFragen, setLoeschenFragen] = useState(false);

  const speichern = async (neu: HelferPerson) => {
    const vorher = person;
    setPerson(neu);
    setStatus({ art: "speichert" });
    try {
      await api(`/api/admin/personen/${neu.id}`, {
        method: "PUT",
        json: { nachname: neu.nachname, vorname: neu.vorname, eventIds: neu.eventIds },
      });
      setStatus({ art: "gespeichert" });
    } catch (e) {
      setPerson(vorher);
      setStatus({ art: "fehler", text: (e as Error).message });
    }
  };
  const loeschen = async () => {
    try {
      await api(`/api/admin/personen/${person.id}`, { method: "DELETE" });
      await props.geloescht();
    } catch (e) {
      setStatus({ art: "fehler", text: (e as Error).message });
    }
  };
  const name = `${person.vorname} ${person.nachname}`;

  return (
    <tr className={status.art === "fehler" ? "zeile-fehler" : undefined}>
      <th scope="row">
        {person.nachname} {person.vorname}
        <span className="zeile-status" role="status">
          {status.art === "speichert" && "speichert …"}
          {status.art === "gespeichert" && "✓ gespeichert"}
          {status.art === "fehler" && `Nicht gespeichert: ${status.text}`}
        </span>
      </th>
      <td className="team-zelle">
        {props.teams.find((t) => t.id === person.teamId)?.name ?? <span className="leise">Ohne IC-Team</span>}
        {person.teamVerloren && <span className="marke">nicht mehr im Team</span>}
      </td>
      {props.events.map((event) => {
        const dabei = person.eventIds.includes(event.id);
        return (
          <td key={event.id} className="haken">
            <label>
              <input
                type="checkbox"
                aria-label={`${name} hilft bei ${event.name}`}
                checked={dabei}
                onChange={() =>
                  void speichern({
                    ...person,
                    eventIds: dabei ? person.eventIds.filter((id) => id !== event.id) : [...person.eventIds, event.id],
                  })
                }
              />
            </label>
          </td>
        );
      })}
      <td className="zahl">{zahl(punkteVon(person, props.events))}</td>
      <td className="aktion">
        {loeschenFragen ? (
          <span className="nachfrage">
            <button className="tcw-btn tcw-btn--danger" onClick={() => void loeschen()}>
              Person löschen
            </button>
            <button className="tcw-btn" onClick={() => setLoeschenFragen(false)}>
              Abbrechen
            </button>
          </span>
        ) : (
          <button className="knopf-icon" aria-label={`${name} löschen`} onClick={() => setLoeschenFragen(true)}>
            ×
          </button>
        )}
      </td>
    </tr>
  );
}

function NeuePerson({ angelegt }: Readonly<{ angelegt: () => Promise<void> }>) {
  const [vorname, setVorname] = useState("");
  const [nachname, setNachname] = useState("");
  const [meldung, setMeldung] = useState<string | null>(null);

  const anlegen = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api("/api/admin/personen", { method: "POST", json: { vorname: vorname.trim(), nachname: nachname.trim(), eventIds: [] } });
      setMeldung(`${vorname} ${nachname} hinzugefügt.`);
      setVorname("");
      setNachname("");
      await angelegt();
    } catch (err) {
      setMeldung(`Nicht hinzugefügt: ${(err as Error).message}`);
    }
  };

  return (
    <details className="klappe">
      <summary>Helfer ohne IC-Team hinzufügen</summary>
      <form className="neu" onSubmit={(e) => void anlegen(e)}>
        <p className="leise">IC-Spieler und ihre Teams kommen automatisch von tcw.sterostxc.ch.</p>
        <label>
          <span>Vorname</span>
          <input value={vorname} onChange={(e) => setVorname(e.target.value)} />
        </label>
        <label>
          <span>Nachname</span>
          <input required value={nachname} onChange={(e) => setNachname(e.target.value)} />
        </label>
        <button className="tcw-btn tcw-btn--primary" type="submit">
          Person hinzufügen
        </button>
        {meldung && (
          <p className="leise" role="status">
            {meldung}
          </p>
        )}
      </form>
    </details>
  );
}

/* ---------- Abgleich mit tcw.sterostxc.ch ---------- */

function Abgleich({ daten, neuLaden }: Readonly<{ daten: HelferDaten; neuLaden: () => Promise<void> }>) {
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const bericht = daten.abgleich;
  const verloren = daten.personen.filter((p) => p.teamVerloren);
  const fehlerText = fehler ?? bericht?.fehler ?? null;
  const warnungen = verloren.length + (bericht?.unscharf.length ?? 0) + (bericht?.neuAngelegt.length ?? 0) + (fehlerText ? 1 : 0);

  let stand = " · noch nie";
  if (bericht) {
    const zeit = new Date(bericht.zeit).toLocaleString("de-CH", { dateStyle: "short", timeStyle: "short" });
    stand = ` · ${zeit} Uhr · ` + (bericht.fehler ? "gescheitert" : `${bericht.teams} Teams, ${bericht.spieler} Spieler`);
  }

  const abgleichen = async () => {
    setLaeuft(true);
    setFehler(null);
    try {
      await api("/api/admin/abgleich", { method: "POST" });
      await neuLaden();
    } catch (e) {
      setFehler((e as Error).message);
    } finally {
      setLaeuft(false);
    }
  };

  return (
    <details className={`klappe ${warnungen > 0 ? "klappe-warnung" : ""}`} open={warnungen > 0}>
      <summary>
        <span>Abgleich mit der Teamliste</span>
        <span className="leise">
          {stand}
          {verloren.length > 0 && ` · ${verloren.length} ohne Team`}
        </span>
      </summary>
      <div className="abgleich">
        <div className="abgleich-kopf">
          <p className="leise">Teams und Spieler kommen von tcw.sterostxc.ch. Der Abgleich läuft stündlich von selbst.</p>
          <button className="tcw-btn" onClick={() => void abgleichen()} disabled={laeuft}>
            {laeuft ? "Gleicht ab …" : "Jetzt abgleichen"}
          </button>
        </div>
        {fehlerText && <p className="hinweis hinweis-fehler">{fehlerText}</p>}
        {verloren.length > 0 && (
          <div className="hinweis hinweis-warnung">
            <strong>
              {verloren.length} {verloren.length === 1 ? "Person ist" : "Personen sind"} keinem Team mehr zugeordnet.
            </strong>{" "}
            Sie standen früher in einem IC-Team, kommen auf tcw.sterostxc.ch aber nicht mehr vor. Ihre Einsätze zählen für kein
            Team.
            <ul>
              {verloren.map((p) => (
                <li key={p.id}>
                  {p.vorname} {p.nachname}
                </li>
              ))}
            </ul>
          </div>
        )}
        {bericht && bericht.unscharf.length > 0 && (
          <div className="hinweis">
            <strong>Über einen ähnlichen Namen zugeordnet, bitte prüfen:</strong>
            <ul>
              {bericht.unscharf.map((u) => (
                <li key={u.spieler}>
                  {u.spieler} (tcw.sterostxc.ch) = {u.person} (hier)
                </li>
              ))}
            </ul>
          </div>
        )}
        {bericht && bericht.neuAngelegt.length > 0 && (
          <p className="hinweis">Neu angelegt, weil hier unbekannt: {bericht.neuAngelegt.join(", ")}.</p>
        )}
      </div>
    </details>
  );
}

/* ---------- Punkte, Teams und Ziele ---------- */

/** Zahlfeld mit Punkt als Dezimaltrenner (Komma wird angenommen), passend zur Anzeige „12.5“. */
function ZahlFeld({ wert, setzen, label, ganz = false }: Readonly<{ wert: number; setzen: (n: number) => void; label: string; ganz?: boolean }>) {
  const [text, setText] = useState(String(wert));
  return (
    <input
      className="zahlfeld"
      inputMode={ganz ? "numeric" : "decimal"}
      aria-label={label}
      value={text}
      required
      pattern={ganz ? String.raw`\d+` : String.raw`\d+([.,]\d+)?`}
      onChange={(e) => {
        setText(e.target.value);
        const zahlWert = Number(e.target.value.replace(",", "."));
        if (e.target.value.trim() !== "" && Number.isFinite(zahlWert)) setzen(zahlWert);
      }}
      onBlur={() => setText(String(wert))}
    />
  );
}

type EventEntwurf = Omit<HelferEvent, "id"> & { id?: number; schluessel: string };
let naechsterSchluessel = 0;
const schluessel = () => `neu-${naechsterSchluessel++}`;
const ausgangsEvents = (d: HelferDaten): EventEntwurf[] => d.events.map((e) => ({ ...e, schluessel: String(e.id) }));

function Konfiguration({ daten, gespeichert }: Readonly<{ daten: HelferDaten; gespeichert: (d: HelferDaten) => void }>) {
  const [saison, setSaison] = useState(daten.saison);
  const [regeln, setRegeln] = useState(daten.regeln);
  const [events, setEvents] = useState<EventEntwurf[]>(ausgangsEvents(daten));
  const [teams, setTeams] = useState<HelferTeam[]>(daten.teams);
  const [meldung, setMeldung] = useState<{ text: string; fehler: boolean } | null>(null);

  const entwurf = {
    saison,
    regeln,
    events: events.map(({ schluessel: _, ...rest }) => rest),
    teams: teams.map(({ id, einzel }) => ({ id, einzel })),
  };
  const gespeicherterStand = JSON.stringify({
    saison: daten.saison,
    regeln: daten.regeln,
    events: daten.events,
    teams: daten.teams.map(({ id, einzel }) => ({ id, einzel })),
  });
  const ungespeichert = JSON.stringify(entwurf) !== gespeicherterStand;

  const geloeschteEvents = daten.events.filter((e) => !events.some((x) => x.id === e.id));
  const einsaetzeWeg = daten.personen.reduce((n, p) => n + p.eventIds.filter((id) => geloeschteEvents.some((e) => e.id === id)).length, 0);

  let statusText = meldung?.text ?? "Alles gespeichert";
  if (ungespeichert && !meldung?.fehler) statusText = "Ungespeicherte Änderungen";

  const speichern = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const neu = await api<HelferDaten>("/api/admin/konfiguration", { method: "PUT", json: entwurf });
      gespeichert(neu);
      setEvents(ausgangsEvents(neu));
      setTeams(neu.teams);
      setMeldung({ text: "Gespeichert. Die Auswertung rechnet ab sofort damit.", fehler: false });
    } catch (err) {
      setMeldung({ text: `Nicht gespeichert: ${(err as Error).message}`, fehler: true });
    }
  };

  return (
    <form className="konfig" onSubmit={(e) => void speichern(e)}>
      <fieldset className="konfig-streifen">
        <legend>Saison und Ziele</legend>
        <label>
          <span>Saison</span>
          <input value={saison} onChange={(e) => setSaison(e.target.value)} required maxLength={20} className="schmal" />
        </label>
        <label>
          <span>Punkteziel des Basisteams</span>
          <ZahlFeld wert={regeln.basisZiel} setzen={(n) => setRegeln({ ...regeln, basisZiel: n })} label="Punkteziel des Basisteams" />
        </label>
        <label>
          <span>Einzel des Basisteams</span>
          <ZahlFeld wert={regeln.basisEinzel} setzen={(n) => setRegeln({ ...regeln, basisEinzel: n })} label="Einzel des Basisteams" ganz />
        </label>
        <label>
          <span>Beteiligungs-Soll (% des Kaders)</span>
          <ZahlFeld
            wert={regeln.beteiligungProzent}
            setzen={(n) => setRegeln({ ...regeln, beteiligungProzent: n })}
            label="Beteiligungs-Soll in Prozent"
            ganz
          />
        </label>
      </fieldset>

      <div className="konfig-raster">
        <fieldset>
          <legend>Events und Punkte pro Person</legend>
          <table className="tabelle">
            <thead>
              <tr>
                <th>Event</th>
                <th>Datum</th>
                <th>Punkte</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {events.map((event, i) => {
                const setze = (aenderung: Partial<EventEntwurf>) => setEvents(events.map((x, j) => (j === i ? { ...x, ...aenderung } : x)));
                return (
                  <tr key={event.schluessel}>
                    <td>
                      <input aria-label="Eventname" value={event.name} onChange={(e) => setze({ name: e.target.value })} required maxLength={100} />
                    </td>
                    <td>
                      <input aria-label="Datum" className="schmal" value={event.datum} onChange={(e) => setze({ datum: e.target.value })} maxLength={50} />
                    </td>
                    <td>
                      <ZahlFeld wert={event.punkte} setzen={(n) => setze({ punkte: n })} label={`Punkte für ${event.name}`} />
                    </td>
                    <td>
                      <button type="button" className="knopf-icon" aria-label={`${event.name} entfernen`} onClick={() => setEvents(events.filter((_, j) => j !== i))}>
                        ×
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {einsaetzeWeg > 0 && (
            <p className="hinweis hinweis-warnung">
              Beim Speichern werden {geloeschteEvents.map((e) => e.name).join(", ")} und {einsaetzeWeg} erfasste Einsätze gelöscht.
            </p>
          )}
          <button type="button" className="tcw-btn" onClick={() => setEvents([...events, { name: "", datum: "", punkte: 1, schluessel: schluessel() }])}>
            Event hinzufügen
          </button>
        </fieldset>

        <fieldset>
          <legend>Einzel pro Team</legend>
          <p className="leise">Die Teams kommen von tcw.sterostxc.ch. Hier lässt sich nur die Zahl der Einzel ändern.</p>
          <table className="tabelle">
            <thead>
              <tr>
                <th>Team</th>
                <th>Einzel</th>
                <th className="zahl">Ziel</th>
              </tr>
            </thead>
            <tbody>
              {teams.map((team, i) => (
                <tr key={team.id}>
                  <td>
                    {team.name}
                    {team.captain && <span className="captain-zeile">Captain: {team.captain}</span>}
                  </td>
                  <td>
                    <ZahlFeld
                      wert={team.einzel}
                      setzen={(n) => setTeams(teams.map((x, j) => (j === i ? { ...x, einzel: n } : x)))}
                      label={`Einzel von ${team.name}`}
                      ganz
                    />
                  </td>
                  <td className="zahl">{zahl(teamZiel(team.einzel, regeln))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </fieldset>
      </div>

      <div className="speichern-leiste">
        <p className={`speichern-status ${meldung?.fehler ? "fehler" : ""}`} role="status">
          {statusText}
        </p>
        <button className="tcw-btn tcw-btn--primary" type="submit" disabled={!ungespeichert}>
          Änderungen speichern
        </button>
      </div>
    </form>
  );
}
