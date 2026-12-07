import { useEffect, useState, type CSSProperties } from "react";
import { teamZiel, type HelferAuswertung, type TeamStand } from "@tcw/shared";
import { api, zahl } from "./api";
import { ThemaSchalter } from "./ThemaSchalter";

/** Das Netz steht in der Mitte: die Bahn reicht bis zum doppelten Ziel, darüber klemmt der Ball an der Grundlinie. */
const SKALA = 2;
const CLUB_SEITE = "https://tcw.sterostxc.ch";
const SCHMAL = "(max-width: 760px)";

type Filter = "alle" | "Damen" | "Herren";
const FILTER: Array<[Filter, string]> = [
  ["alle", "Alle"],
  ["Damen", "Damen"],
  ["Herren", "Herren"],
];

export function Auswertung() {
  const [daten, setDaten] = useState<HelferAuswertung | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("alle");

  useEffect(() => {
    api<HelferAuswertung>("/api/auswertung").then(setDaten, (e: Error) => setFehler(e.message));
  }, []);

  const erreicht = daten?.teams.filter((t) => t.anteil >= 1).length ?? 0;
  const sichtbar = daten?.teams.filter((t) => filter === "alle" || t.name.startsWith(filter)) ?? [];

  return (
    <div className="oeffentlich">
      <header className="kopf">
        <div className="kopf-innen">
          <div className="kopf-marke">
            <img src="/logo-tcw.png" alt="" className="kopf-logo" />
            <div>
              <p className="kopf-zeile">TC Waidberg</p>
              <h1>Helferpunkte {daten?.saison}</h1>
            </div>
          </div>
          <ThemaSchalter />
        </div>
      </header>

      <main className="inhalt">
        <div className="intro">
          <p className="intro-lead">
            Jeder Helfereinsatz bringt deinem Team Punkte. Liegt der Ball hinter dem Netz, ist das Ziel geschafft.
          </p>
          {daten && daten.teams.length > 0 && (
            <p className="kopf-zahl">
              <b>
                {erreicht}/{daten.teams.length}
              </b>
              <span>Teams über dem Netz</span>
            </p>
          )}
        </div>
        {fehler && <p className="hinweis hinweis-fehler">Die Auswertung konnte nicht geladen werden: {fehler}</p>}
        {!daten && !fehler && <p className="laden">Auswertung wird geladen …</p>}
        {daten?.teams.length === 0 && <p className="hinweis">Für diese Saison sind noch keine Teams erfasst.</p>}
        {daten && daten.teams.length > 0 && (
          <>
            <div className="leiste">
              <div className="umschalter" role="group" aria-label="Teams filtern">
                {FILTER.map(([wert, text]) => (
                  <button key={wert} aria-pressed={filter === wert} onClick={() => setFilter(wert)}>
                    {text}
                  </button>
                ))}
              </div>
              <p className="stand">Stand: angemeldete Einsätze. Ob jemand wirklich da war, wird noch nicht geprüft.</p>
            </div>
            <section className="platz" aria-label="Helferpunkte pro Team">
              <div className="achse" aria-hidden>
                <span>0</span>
                <span className="achse-netz">Netz = Ziel</span>
                <span>2× Ziel</span>
              </div>
              <ol className="teams">
                {sichtbar.map((team, index) => (
                  <TeamZeile key={team.teamId} team={team} index={index} />
                ))}
              </ol>
            </section>
          </>
        )}
        {daten && <Erklaerung daten={daten} />}
      </main>

      <footer className="fuss">
        <a href={CLUB_SEITE}>← TC Waidberg · tcw.sterostxc.ch</a>
      </footer>
    </div>
  );
}

function TeamZeile({ team, index }: Readonly<{ team: TeamStand; index: number }>) {
  const ballPos = (Math.min(team.anteil, SKALA) / SKALA) * 100;
  const differenz = team.punkte - team.ziel;
  const beteiligungOk = team.beteiligte >= team.zielBeteiligte;
  const fehlend = `${-differenz === 1 ? "fehlt" : "fehlen"} ${zahl(-differenz)}`;
  const abstand = differenz >= 0 ? `+${zahl(differenz)}` : fehlend;
  const stand = differenz >= 0 ? "Ziel erreicht" : "es " + fehlend;
  return (
    <li id={`team-${team.teamId}`} className={`team ${differenz >= 0 ? "team-drueben" : ""}`} style={{ "--i": index } as CSSProperties}>
      <div className="team-name">
        <a href={`#team-${team.teamId}`}>{team.name}</a>
        {team.captain && <span className="team-captain">Captain: {team.captain}</span>}
        <span className={beteiligungOk ? "ok" : undefined}>
          {team.beteiligte} von {team.spieler} haben geholfen · Soll {team.zielBeteiligte}
        </span>
      </div>
      <div
        className="bahn"
        role="img"
        aria-label={`${zahl(team.punkte)} von ${zahl(team.ziel)} Punkten, ${stand}`}
      >
        <div className="bahn-spur" style={{ width: `${ballPos}%` }} />
        <div className="bahn-netz" />
        <div className="bahn-ball" style={{ left: `${ballPos}%` }} />
      </div>
      <div className="team-zahlen">
        <span className="team-punkte">
          <b>{zahl(team.punkte)}</b>/{zahl(team.ziel)}
        </span>
        <span className={differenz >= 0 ? "plus" : "fehlt"}>
          {abstand}
        </span>
      </div>
    </li>
  );
}

function Erklaerung({ daten }: Readonly<{ daten: HelferAuswertung }>) {
  const { regeln } = daten;
  const einzelZahlen = [...new Set(daten.teams.map((t) => t.einzel))].sort((a, b) => a - b);
  // Am Handy zugeklappt, damit die Rangliste nicht unter einer langen Erklärung verschwindet.
  const [offen] = useState(() => !window.matchMedia(SCHMAL).matches);
  return (
    <details className="erklaerung" open={offen}>
      <summary>
        <h2>So wird gerechnet</h2>
      </summary>
      <div className="erklaerung-raster">
        <div>
          <h3>Punkte pro Einsatz</h3>
          <p>
            Wer bei einem Event hilft, holt dafür einmal Punkte für sein Team. Mehrere Schichten am selben Event zählen
            nicht doppelt.
          </p>
          <table className="tabelle">
            <tbody>
              {daten.events.map((event) => (
                <tr key={event.id}>
                  <td>
                    {event.name} <span className="leise">{event.datum}</span>
                  </td>
                  <td className="zahl">{zahl(event.punkte)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <h3>Ziel pro Team</h3>
          <p>
            Teams mit mehr Einzeln haben mehr Spieler und deshalb ein höheres Ziel. Ein Team mit {regeln.basisEinzel} Einzeln
            braucht {zahl(regeln.basisZiel)} Punkte, jedes weitere Einzel bringt {zahl(regeln.basisZiel / regeln.basisEinzel)}{" "}
            Punkte dazu (auf halbe Punkte aufgerundet).
          </p>
          <table className="tabelle">
            <tbody>
              {einzelZahlen.map((einzel) => (
                <tr key={einzel}>
                  <td>{einzel} Einzel</td>
                  <td className="zahl">{zahl(teamZiel(einzel, regeln))} Punkte</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <h3>Beteiligung: nicht nur die üblichen Drei</h3>
          <p>
            Das Ziel soll nicht an zwei, drei Personen hängen. Deshalb steht bei jedem Team, wie viele Spieler mindestens
            einmal geholfen haben. Soll: {regeln.beteiligungProzent} % des Kaders, aufgerundet.
          </p>
          <h3>Wer zählt</h3>
          <p>
            Gezählt werden die Spieler, die auf tcw.sterostxc.ch in einem Interclub-Team stehen. Helferinnen und Helfer ohne
            IC-Team sind genauso willkommen, erscheinen aber in keiner Teamwertung.
          </p>
        </div>
      </div>
    </details>
  );
}
