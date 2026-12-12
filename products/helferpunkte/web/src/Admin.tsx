import { useEffect, useMemo, useState } from "react";
import { teamZiel, type HelferDaten, type HelferEvent, type HelferPerson, type HelferTeam } from "@tcw/shared";
import { api, zahl } from "./api";
import { ThemaSchalter } from "./ThemaSchalter";

type Reiter = "einsaetze" | "punkte";
const OEFFENTLICHE_SEITE = "https://tcwhelfer.sterostxc.ch";
const TCW_ADMIN = "https://tcwadmin.sterostxc.ch";
const KEIN_TEAM = "";
const FILTER_ALLE = "alle";
const FILTER_IC = "ic";

function passtZumFilter(person: HelferPerson, filter: string): boolean {
  if (filter === FILTER_ALLE) return true;
  if (filter === FILTER_IC) return person.teamId !== null;
  return String(person.teamId ?? KEIN_TEAM) === filter;
}

export function Admin() {
  const [daten, setDaten] = useState<HelferDaten | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [reiter, setReiter] = useState<Reiter>("einsaetze");

  const laden = () =>
    api<HelferDaten>("/api/admin/daten").then(
      (neu) => {
        setDaten(neu);
        setFehler(null);
      },
      (e: Error) => setFehler(e.message),
    );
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
      <p className="hinweis">
        Anlässe, Punkte und Einsätze pflegt man im{" "}
        <a href={TCW_ADMIN} target="_blank" rel="noreferrer">TCW-Admin ↗</a> unter „Helfer“ (eintragen, erledigt markieren). Diese Liste zeigt, was
        daraus zählt: Kader aus der Teamzuordnung der Saison, dazu alle, die geholfen haben.
      </p>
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
          </select>
        </label>
        <p className="leise">
          {sichtbar.length} von {daten.personen.length} Personen.
        </p>
      </div>
      {/* Scrolls on its own: focusable so the keyboard can scroll it too. */}
      <section className="raster-rahmen" tabIndex={0} aria-label="Personen und Einsätze">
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
            </tr>
            <tr className="summen">
              <th className="ecke">Helfer je Event</th>
              <th><span className="sr">keine Summe</span></th>
              {daten.events.map((e) => (
                <th key={e.id} className="zahl-mitte">
                  {sichtbar.filter((p) => p.eventIds.includes(e.id)).length}
                </th>
              ))}
              <th><span className="sr">keine Summe</span></th>
            </tr>
          </thead>
          <tbody>
            {sichtbar.map((person) => (
              <PersonZeile key={person.id} person={person} events={daten.events} teams={daten.teams} />
            ))}
          </tbody>
        </table>
        {sichtbar.length === 0 && <p className="leer">Keine Person passt zu Suche und Filter.</p>}
      </section>
    </>
  );
}

function PersonZeile({ person, events, teams }: Readonly<{ person: HelferPerson; events: HelferEvent[]; teams: HelferTeam[] }>) {
  return (
    <tr>
      <th scope="row">{person.nachname} {person.vorname}</th>
      <td className="team-zelle">{teams.find((t) => t.id === person.teamId)?.name ?? <span className="leise">Ohne IC-Team</span>}</td>
      {events.map((event) => (
        <td key={event.id} className="haken">
          {person.eventIds.includes(event.id) ? <><span aria-hidden="true">✓</span><span className="sr">hilft bei {event.name}</span></> : null}
        </td>
      ))}
      <td className="zahl">{zahl(punkteVon(person, events))}</td>
    </tr>
  );
}

function Abgleich({ daten, neuLaden }: Readonly<{ daten: HelferDaten; neuLaden: () => Promise<void> }>) {
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const bericht = daten.abgleich;
  const fehlerText = fehler ?? bericht?.fehler ?? null;
  const warnungen = fehlerText ? 1 : 0;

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
        </span>
      </summary>
      <div className="abgleich">
        <div className="abgleich-kopf">
          <p className="leise">Teams und Captains kommen von tcw.sterostxc.ch. Der Abgleich läuft stündlich von selbst.</p>
          <button className="tcw-btn" onClick={() => void abgleichen()} disabled={laeuft}>
            {laeuft ? "Gleicht ab …" : "Jetzt abgleichen"}
          </button>
        </div>
        {fehlerText && <p className="hinweis hinweis-fehler">{fehlerText}</p>}
      </div>
    </details>
  );
}

/* ---------- Punkte, Teams und Ziele ---------- */

/**
 * Zahlfeld mit Punkt als Dezimaltrenner (Komma wird angenommen), passend zur Anzeige „12.5“.
 * `positiv`: 0 ist ungültig (der Wert ist ein Teiler); das Feld meldet es und der alte Wert bleibt.
 */
function ZahlFeld({ wert, setzen, label, ganz = false, positiv = false }: Readonly<{
  wert: number; setzen: (n: number) => void; label: string; ganz?: boolean; positiv?: boolean;
}>) {
  const [text, setText] = useState(String(wert));
  let muster = ganz ? String.raw`\d+` : String.raw`\d+([.,]\d+)?`;
  if (positiv) muster = String.raw`0*[1-9]\d*`;
  return (
    <input
      className="zahlfeld"
      inputMode={ganz ? "numeric" : "decimal"}
      aria-label={label}
      value={text}
      required
      pattern={muster}
      onChange={(e) => {
        setText(e.target.value);
        const zahlWert = Number(e.target.value.replace(",", "."));
        if (e.target.value.trim() !== "" && Number.isFinite(zahlWert) && (!positiv || zahlWert > 0)) setzen(zahlWert);
      }}
      onBlur={() => setText(String(wert))}
    />
  );
}


function Konfiguration({ daten, gespeichert }: Readonly<{ daten: HelferDaten; gespeichert: (d: HelferDaten) => void }>) {
  const [saison, setSaison] = useState(daten.saison);
  const [regeln, setRegeln] = useState(daten.regeln);
  const [teams, setTeams] = useState<HelferTeam[]>(daten.teams);
  const [meldung, setMeldung] = useState<{ text: string; fehler: boolean } | null>(null);
  const [speichert, setSpeichert] = useState(false);

  const entwurf = {
    saison,
    regeln,
    teams: teams.map(({ id, einzel }) => ({ id, einzel })),
  };
  const gespeicherterStand = JSON.stringify({
    saison: daten.saison,
    regeln: daten.regeln,
    teams: daten.teams.map(({ id, einzel }) => ({ id, einzel })),
  });
  const ungespeichert = JSON.stringify(entwurf) !== gespeicherterStand;

  let statusText = meldung?.text ?? "Alles gespeichert";
  if (ungespeichert && !meldung?.fehler) statusText = "Ungespeicherte Änderungen";
  if (speichert) statusText = "Wird gespeichert …";

  const speichern = async (e: React.FormEvent) => {
    e.preventDefault();
    setSpeichert(true);
    try {
      const neu = await api<HelferDaten>("/api/admin/konfiguration", { method: "PUT", json: entwurf });
      gespeichert(neu);
      setSaison(neu.saison);
      setRegeln(neu.regeln);
      setTeams(neu.teams);
      setMeldung({ text: "Gespeichert. Die Auswertung rechnet ab sofort damit.", fehler: false });
    } catch (err) {
      setMeldung({ text: `Nicht gespeichert: ${(err as Error).message}`, fehler: true });
    } finally {
      setSpeichert(false);
    }
  };

  return (
    <form className="konfig" onSubmit={(e) => void speichern(e)}>
      {/* Locked while saving: the answer would otherwise overwrite what is typed meanwhile. */}
      <fieldset className="konfig-sperre" disabled={speichert}>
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
          <ZahlFeld wert={regeln.basisEinzel} setzen={(n) => setRegeln({ ...regeln, basisEinzel: n })} label="Einzel des Basisteams" ganz positiv />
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
          <legend>Anlässe und Punkte pro Person</legend>
          <p className="leise">Aus dem TCW-Admin (Helfer, Saison {daten.saison}); dort ändern.</p>
          <table className="tabelle">
            <thead>
              <tr>
                <th>Anlass</th>
                <th>Datum</th>
                <th className="zahl">Punkte</th>
              </tr>
            </thead>
            <tbody>
              {daten.events.map((event) => (
                <tr key={event.id}>
                  <td>{event.name}</td>
                  <td>{event.datum}</td>
                  <td className="zahl">{zahl(event.punkte)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {daten.events.length === 0 && <p className="leer">Für diese Saison gibt es im TCW-Admin noch keine Anlässe.</p>}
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
      </fieldset>
    </form>
  );
}
