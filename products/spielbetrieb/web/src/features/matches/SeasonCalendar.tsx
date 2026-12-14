import { useEffect, useState, type JSX } from "react";
import type { InterclubCalendar, InterclubDate, InterclubPhase, PublicTeam } from "@tcw/shared";
import { useI18n } from "../../i18n/I18nProvider.js";
import { publicApi } from "../../api/client.js";
import { useResource } from "../../api/useResource.js";
import { ResourceView } from "../../components/ResourceView.js";
import { teamPhotoPanelUrl, teamPhotoFocusY } from "../teams/teamPhotos.js";
import { formatRoundDate, teamPhases } from "./calendar.js";
import "./calendar.css";

function RoundDate({ entry, phase }: Readonly<{ entry: InterclubDate; phase: InterclubPhase }>): JSX.Element {
  const { t, locale } = useI18n();
  const date = formatRoundDate(entry, locale);
  const reserve = phase.name === "groupReserves" || phase.name === "playoffReserves";
  const cutoff = phase.deadline && phase.name === "groupReserves";
  const label = t(reserve ? "ic.reserve" : "matches.round", { round: entry.number });
  return (
    <li>
      <div>
        <span>{cutoff ? t(`ic.${entry.note}`) : label}</span>
        <strong>{phase.deadline ? t("ic.by", { date }) : date}</strong>
      </div>
      {!cutoff && entry.note && <small>{t(`ic.${entry.note}`)}</small>}
    </li>
  );
}

function TeamList({ title, teams }: Readonly<{ title: string; teams: PublicTeam[] }>): JSX.Element {
  const { translateKnown } = useI18n();
  return (
    <section>
      <h3>{title}</h3>
      <div className="ic-teams">
        {teams.map((team) => {
          const photo = teamPhotoPanelUrl(team.id);
          return (
            <a key={team.id} href={`#matches/team-${team.id}`}>
              {photo && <img src={photo} alt="" loading="lazy" style={{ objectPosition: `center ${teamPhotoFocusY(team.id)}` }} />}
              {translateKnown(team.title)}
              <span aria-hidden="true">›</span>
            </a>
          );
        })}
      </div>
    </section>
  );
}

function Rounds({ phases, year }: Readonly<{ phases: InterclubPhase[]; year: number }>): JSX.Element {
  const { t } = useI18n();
  return (
    <>
      <div className="ic-calendar__grid">
        {phases.map((phase) => (
          <section className="ic-calendar__phase" key={phase.name}>
            <h3>{t(`ic.${phase.name}`)}</h3>
            <ul>
              {phase.dates.map((entry) => <RoundDate key={entry.number} entry={entry} phase={phase} />)}
            </ul>
            {phase.note && <small>{t(`ic.${phase.note}`)}</small>}
          </section>
        ))}
      </div>
      <details>
        <summary>{t("ic.weather")}</summary>
        <p>{t("ic.rules")}</p>
      </details>
      <small>Swiss Tennis · {t("ic.calendar", { year })}</small>
    </>
  );
}

function LeagueCalendar({ calendar }: Readonly<{ calendar: InterclubCalendar }>): JSX.Element {
  const { t } = useI18n();
  const [league, setLeague] = useState("");
  const group = calendar.leagues.find((item) => item.league === league) ?? calendar.leagues[0];
  if (!group) return <p>{t("matches.loadError")}</p>;
  return (
    <>
      <div className="ic-calendar__head">
        <h2>{t("start.interclub")} {calendar.year}</h2>
        <select value={group.league} onChange={(event) => setLeague(event.target.value)} aria-label={t("matches.league")}>
          {calendar.leagues.map((item) => <option key={item.league} value={item.league}>{t(`ic.${item.league}`)}</option>)}
        </select>
      </div>
      {(group.league === "standard" || group.league === "lower") && <p>{t(`ic.${group.league}Info`)}</p>}
      <Rounds phases={group.phases} year={calendar.year} />
    </>
  );
}

function TeamCalendar({ calendar, teamId }: Readonly<{ calendar: InterclubCalendar; teamId?: number }>): JSX.Element {
  const { t, translateKnown } = useI18n();
  const state = useResource(() => publicApi.teams(), []);
  return (
    <ResourceView state={state} errorKey="teams.loadError">
      {(teams) => {
        if (teams.season !== calendar.year) return <p>{t("ic.noPlan")}</p>;
        if (teamId !== undefined) {
          const team = [...teams.damen, ...teams.herren].find((item) => item.id === teamId);
          const phases = team && teamPhases(calendar, team);
          if (!team || !phases) return <p>{t("ic.noPlan")}</p>;
          return (
            <>
              <h2 className="ic-calendar__head">{translateKnown(team.title)}</h2>
              <Rounds phases={phases} year={calendar.year} />
            </>
          );
        }
        return (
          <>
            <h2 className="ic-calendar__head">{t("ic.chooseTeam")}</h2>
            <div className="ic-calendar__grid">
              <TeamList teams={teams.damen} title={t("gender.women")} />
              <TeamList teams={teams.herren} title={t("gender.men")} />
            </div>
          </>
        );
      }}
    </ResourceView>
  );
}

export function SeasonCalendar({ calendar, section }: Readonly<{
  calendar: InterclubCalendar;
  section?: string;
}>): JSX.Element {
  const { t } = useI18n();
  const teamId = section?.startsWith("team-") ? Number(section.slice(5)) : undefined;
  useEffect(() => {
    if (teamId !== undefined) window.scrollTo({ top: 0, behavior: "instant" });
  }, [teamId]);

  return (
    <section className="ic-calendar">
      {(section === "leagues" || teamId !== undefined) && (
        <a className="link-btn" href="#matches/teams">← {t("ic.allTeams")}</a>
      )}
      {section === "leagues" ? <LeagueCalendar calendar={calendar} /> : (
        <>
          <TeamCalendar calendar={calendar} teamId={teamId} />
          <a className="link-btn ic-leagues" href="#matches/leagues">{t("ic.allLeagues")} →</a>
        </>
      )}
    </section>
  );
}
