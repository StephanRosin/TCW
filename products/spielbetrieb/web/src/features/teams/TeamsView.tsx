/**
 * Teams-Ansicht: Damen/Herren-Umschalter mit Teamkarten und Spielerlisten.
 */
import { useState, type CSSProperties, type JSX } from "react";
import { CAPTAIN_STATUS, type PublicPlayer, type PublicTeam } from "@tcw/shared";
import { publicApi } from "../../api/client.js";
import { useResource } from "../../api/useResource.js";
import { ResourceView } from "../../components/ResourceView.js";
import { useI18n } from "../../i18n/I18nProvider.js";
import { translateTrainingDays } from "../../lib/trainingDays.js";
import { teamPhotoFocusY, teamPhotoPanelUrl, teamPhotoUrl, teamPhotoZoom } from "./teamPhotos.js";
import { TeamPhotoModal } from "./TeamPhotoModal.js";

type GenderSection = "damen" | "herren";

interface ActivePhoto {
  src: string;
  title: string;
}

function PlayerName({ player }: Readonly<{ player: PublicPlayer }>): JSX.Element {
  const { t } = useI18n();
  const isLeader =
    player.captainStatus === CAPTAIN_STATUS.captain ||
    player.captainStatus === CAPTAIN_STATUS.viceCaptain;
  const viceTag = player.captainStatus === CAPTAIN_STATUS.viceCaptain ? t("teams.viceCaptain") : "";
  const tag = player.captainStatus === CAPTAIN_STATUS.captain ? t("teams.captain") : viceTag;

  const nameNode = player.myTennisUrl ? (
    <a className="team-profile" href={player.myTennisUrl} target="_blank" rel="noopener noreferrer">
      {player.name}
    </a>
  ) : (
    player.name
  );

  return (
    <span className={isLeader ? "player-name player-name--captain" : "player-name"}>
      {nameNode}
      {tag ? <span className="captain-tag">{tag}</span> : null}
    </span>
  );
}

function TeamCard({
  team,
  onOpenPhoto,
  showCalendar,
}: Readonly<{
  team: PublicTeam;
  showCalendar: boolean;
  onOpenPhoto: (photo: ActivePhoto) => void;
}>): JSX.Element {
  const { t, translateKnown } = useI18n();
  const displayTitle = translateKnown(team.title);
  const photoUrl = teamPhotoUrl(team.id);
  const panelUrl = teamPhotoPanelUrl(team.id);
  const photoStyle = panelUrl
    ? ({
        "--team-photo": `url('${panelUrl}')`,
        "--team-photo-y": teamPhotoFocusY(team.id) ?? "35%",
        ...(teamPhotoZoom(team.id) ? { "--team-photo-zoom": teamPhotoZoom(team.id) } : {}),
      } as CSSProperties)
    : undefined;

  return (
    <article className="team-card">
      {photoUrl && panelUrl && (
        <button type="button" className="team-photo" style={photoStyle}
          aria-label={`${t("teams.showPhoto")} · ${displayTitle}`}
          onClick={() => onOpenPhoto({ src: photoUrl, title: displayTitle })}>
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5" />
          </svg>
        </button>
      )}
      <div className="team-info">
        <h2>{displayTitle}</h2>
        <div className="team-meta">
          {team.trainingstag && (
            <span title={t("teams.trainingDay", { value: translateTrainingDays(team.trainingstag, t) })}>
              <svg aria-hidden="true" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4m10-4v4M3 10h18M8 15h1m5 0h1" /></svg>
              {translateTrainingDays(team.trainingstag, t)}
            </span>
          )}
          {team.teamziel && (
            <span title={t("teams.goal", { value: team.teamziel })}>
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 21V4c6-5 9 4 16 0v10c-7 4-10-5-16 0" /></svg>
              {team.teamziel}
            </span>
          )}
        </div>
        {showCalendar && (
          <a className="link-btn" href={`#matches/team-${team.id}`} aria-label={`${t("nav.matches")} · ${displayTitle}`}>
            {t("nav.matches")} →
          </a>
        )}
        <table className="team-board">
          <tbody>
            {team.players.map((player) => (
              <tr key={player.id} className="player-row">
                <td className="numeric">
                  {player.klassierung ? <span className="player-rank">{player.klassierung}</span> : null}
                </td>
                <td>
                  <PlayerName player={player} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </article>
  );
}

export function TeamsView({ calendarYear }: Readonly<{ calendarYear?: number }>): JSX.Element {
  const { t } = useI18n();
  const state = useResource(() => publicApi.teams(), []);
  const [section, setSection] = useState<GenderSection>("damen");
  const [photo, setPhoto] = useState<ActivePhoto | null>(null);

  return (
    <section>
      <div className="season">
        <div>
          {state.status === "ready" && <div className="season__year">{t("app.season", { year: state.data.season })}</div>}
          <h1>{t("app.heading")}</h1>
        </div>
        <div className="season__tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={section === "damen"}
            onClick={() => setSection("damen")}
          >
            {t("gender.women")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === "herren"}
            onClick={() => setSection("herren")}
          >
            {t("gender.men")}
          </button>
        </div>
      </div>

      <ResourceView state={state} errorKey="teams.loadError">
        {(data) => {
          const teams = section === "damen" ? data.damen : data.herren;
          if (teams.length === 0) {
            return <div className="state">{t("teams.empty")}</div>;
          }
          return (
            <div className="team-grid">
              {teams.map((team) => (
                <TeamCard key={team.id} team={team} showCalendar={calendarYear === data.season} onOpenPhoto={setPhoto} />
              ))}
            </div>
          );
        }}
      </ResourceView>

      {photo ? (
        <TeamPhotoModal src={photo.src} title={photo.title} onClose={() => setPhoto(null)} />
      ) : null}
    </section>
  );
}
