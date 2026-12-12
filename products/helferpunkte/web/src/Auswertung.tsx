import { useEffect, useState, type CSSProperties } from "react";
import { teamZiel, type HelferAuswertung, type HelferEvent, type TeamStand } from "@tcw/shared";
import { CompactHeader, useI18n } from "@tcw/tournament-ui";
import { api } from "./api";

/** Das Netz steht in der Mitte: die Bahn reicht bis zum doppelten Ziel, darüber klemmt der Ball an der Grundlinie. */
const SKALA = 2;
const CLUB_SEITE = "https://tcw.sterostxc.ch";
const HELFER_APP = "https://helfer.sterostxc.ch/";
const SCHMAL = "(max-width: 760px)";

type Filter = "alle" | "Damen" | "Herren";
const FILTER: Array<[Filter, string]> = [
  ["alle", "filter.all"],
  ["Damen", "gender.women"],
  ["Herren", "gender.men"],
];

/** Numbers as the language writes them (12.5 / 12,5). */
function useZahl(): (wert: number) => string {
  const { locale } = useI18n();
  return (wert) => wert.toLocaleString(locale, { maximumFractionDigits: 1 });
}

/** German keeps the club's short form („17.–26.7.“); the others format the ISO days in their own way. */
function eventDatum(event: HelferEvent, language: string, locale: string): string {
  const tage = event.tage;
  if (language === "de" || !tage || tage.length === 0) return event.datum;
  const fmt = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" });
  const datum = (iso: string) => new Date(`${iso}T00:00:00Z`);
  const folgen = tage.every((tag, i) => i === 0 || datum(tag).getTime() - datum(tage[i - 1]!).getTime() === 86_400_000);
  if (tage.length === 1) return fmt.format(datum(tage[0]!));
  if (folgen) return fmt.formatRange(datum(tage[0]!), datum(tage.at(-1)!));
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(tage.map((tag) => fmt.format(datum(tag))));
}

export function Auswertung() {
  const { t } = useI18n();
  const [daten, setDaten] = useState<HelferAuswertung | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("alle");

  useEffect(() => {
    api<HelferAuswertung>("/api/auswertung").then(setDaten, (e: Error) => setFehler(e.message));
  }, []);
  useEffect(() => {
    document.title = t("app.documentTitle");
  }, [t]);

  const erreicht = daten?.teams.filter((t) => t.anteil >= 1).length ?? 0;
  const sichtbar = daten?.teams.filter((t) => filter === "alle" || t.name.startsWith(filter)) ?? [];

  return (
    <div className="oeffentlich">
      <CompactHeader>
        <a href={CLUB_SEITE}>{t("nav.club")} <span className="tcw-btn__icon" aria-hidden="true">↗</span></a>
        <a href={HELFER_APP}>{t("intro.cta")} <span className="tcw-btn__icon" aria-hidden="true">↗</span></a>
      </CompactHeader>

      <main className="inhalt">
        <div className="season">
          <div>
            {daten && <div className="season__year">{t("app.season", { year: daten.saison })}</div>}
            <h1>{t("app.title", { season: "" }).trim()}</h1>
          </div>
          {daten && daten.teams.length > 0 && (
            <div className="season__tabs" role="group" aria-label={t("filter.label")}>
              {FILTER.map(([wert, schluessel]) => (
                <button key={wert} aria-pressed={filter === wert} onClick={() => setFilter(wert)}>
                  {t(schluessel)}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="wertung">
          <div className="intro">
            <div className="intro-text">
              <p className="intro-lead">
                {t("intro.lead")}
              </p>
              <a className="tcw-btn tcw-btn--primary tcw-btn--arrow intro-link" href={HELFER_APP}>{t("intro.cta")}</a>
            </div>
            {daten && daten.teams.length > 0 && (
              <p className="kopf-zahl">
                <b>
                  {erreicht}/{daten.teams.length}
                </b>
                <span>{t("intro.overNet")}</span>
              </p>
            )}
          </div>
          {fehler && <p className="hinweis hinweis-fehler">{t("state.error", { error: fehler })}</p>}
          {!daten && !fehler && <p className="laden">{t("state.loading")}</p>}
          {daten?.teams.length === 0 && <p className="hinweis">{t("state.empty")}</p>}
          {daten && daten.teams.length > 0 && (
            <>
              <div className="leiste">
                <p className="stand">
                  {t("stand")}
                  {daten.teams.some((team) => team.prognose > team.punkte) && ` ${t("standForecast")}`}
                </p>
              </div>
              <section className="platz" aria-label={t("chart.label")}>
                <div className="achse" aria-hidden>
                  <span>0</span>
                  <span className="achse-netz">{t("axis.net")}</span>
                  <span>{t("axis.double")}</span>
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
        </div>
      </main>

      <footer className="fuss">
        <a href={CLUB_SEITE}>{t("footer.back")}</a>
      </footer>
    </div>
  );
}

function TeamZeile({ team, index }: Readonly<{ team: TeamStand; index: number }>) {
  const { t, tp, translateKnown } = useI18n();
  const zahl = useZahl();
  const ballPos = (Math.min(team.anteil, SKALA) / SKALA) * 100;
  // Prognose: feste Anmeldungen, die noch anstehen; eine helle Spur vom Ball bis dorthin.
  const prognose = team.prognose > team.punkte && team.ziel > 0 ? t("team.forecast", { n: zahl(team.prognose) }) : null;
  const prognosePos = (Math.min(team.prognose / team.ziel, SKALA) / SKALA) * 100;
  const differenz = team.punkte - team.ziel;
  const beteiligungOk = team.beteiligte >= team.zielBeteiligte;
  const abstand = differenz >= 0 ? `+${zahl(differenz)}` : tp("team.gap", -differenz, { n: zahl(-differenz) });
  const stand = differenz >= 0 ? t("team.reached") : tp("team.missing", -differenz, { n: zahl(-differenz) });
  return (
    <li id={`team-${team.teamId}`} className={`team ${differenz >= 0 ? "team-drueben" : ""}`} style={{ "--i": index } as CSSProperties}>
      <div className="team-name">
        <a href={`#team-${team.teamId}`}>{translateKnown(team.name)}</a>
        {team.captain && <span className="team-captain">{t("team.captain", { name: team.captain })}</span>}
        <span className={beteiligungOk ? "ok" : undefined}>
          {t("team.involved", { involved: team.beteiligte, players: team.spieler, target: team.zielBeteiligte })}
        </span>
      </div>
      <div
        className="bahn"
        role="img"
        aria-label={[t("team.bar", { points: zahl(team.punkte), target: zahl(team.ziel), status: stand }), prognose].filter(Boolean).join(", ")}
      >
        <div className="bahn-spur" style={{ width: `${ballPos}%` }} />
        {prognose && <div className="bahn-prognose" style={{ left: `${ballPos}%`, width: `${prognosePos - ballPos}%` }} />}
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
        {prognose && <span className="team-prognose">{prognose}</span>}
      </div>
    </li>
  );
}

function Erklaerung({ daten }: Readonly<{ daten: HelferAuswertung }>) {
  const { t, tp, language, locale } = useI18n();
  const zahl = useZahl();
  const { regeln } = daten;
  const prozent = new Intl.NumberFormat(locale, { style: "percent" }).format(regeln.beteiligungProzent / 100);
  const einzelZahlen = [...new Set(daten.teams.map((t) => t.einzel))].sort((a, b) => a - b);
  // Am Handy zugeklappt, damit die Rangliste nicht unter einer langen Erklärung verschwindet.
  const [offen] = useState(() => !window.matchMedia(SCHMAL).matches);
  return (
    <details className="erklaerung" open={offen}>
      <summary>
        <h2>{t("explain.title")}</h2>
      </summary>
      <div className="erklaerung-raster">
        <div>
          <h3>{t("explain.pointsTitle")}</h3>
          <p>{t("explain.pointsText")}</p>
          <table className="tabelle">
            <tbody>
              {daten.events.map((event) => (
                <tr key={event.id}>
                  <td>
                    {event.name} <span className="leise">{eventDatum(event, language, locale)}</span>
                  </td>
                  <td className="zahl">{zahl(event.punkte)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <h3>{t("explain.targetTitle")}</h3>
          <p>
            {t("explain.targetText", {
              base: regeln.basisEinzel,
              points: zahl(regeln.basisZiel),
              step: zahl(regeln.basisZiel / regeln.basisEinzel),
            })}
          </p>
          <table className="tabelle">
            <tbody>
              {einzelZahlen.map((einzel) => (
                <tr key={einzel}>
                  <td>{tp("explain.singles", einzel)}</td>
                  <td className="zahl">{tp("explain.points", teamZiel(einzel, regeln), { n: zahl(teamZiel(einzel, regeln)) })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <h3>{t("explain.involvementTitle")}</h3>
          <p>{t("explain.involvementText", { pct: prozent })}</p>
          <h3>{t("explain.whoTitle")}</h3>
          <p>{t("explain.whoText")}</p>
        </div>
      </div>
    </details>
  );
}
