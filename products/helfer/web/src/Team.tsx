import { useEffect, useState, type JSX } from "react";
import type { MemberTeam, PersonChoice } from "./api.js";
import { useI18n } from "@tcw/tournament-ui";
import { useFormat } from "./format.js";

/** "Mein Team": the Hauptteam's Helferpunkte progress, per person the device knows. */
export function Team({ teams }: Readonly<{ teams: { person: PersonChoice; team: MemberTeam }[] }>): JSX.Element {
  const { t, translateKnown } = useI18n();
  const { points } = useFormat();
  const [index, setIndex] = useState(0);
  useEffect(() => setIndex(0), [teams.length]);
  const current = teams[index];
  if (!current) return <p className="empty">{t("team.none")}</p>;
  const { team } = current;
  const share = team.target > 0 ? Math.min(1, team.points / team.target) : 0;
  const involvedShare = team.involvedTarget > 0 ? Math.min(1, team.involved / team.involvedTarget) : 0;
  return (
    <>
      {teams.length > 1 && (
        <div className="tcw-theme-switch person-switch" role="group" aria-label={t("team.person")}>
          {teams.map((t, i) => <button key={t.person.id} type="button" aria-pressed={i === index} onClick={() => setIndex(i)}>{t.person.label}</button>)}
        </div>
      )}
      <section className="panel team">
        <h2 className="team__name">{translateKnown(team.name)}</h2>
        <div className="meter">
          <div className="meter__label"><span>{t("team.points")}</span><strong className="num">{t("team.of", { a: points(team.points), b: points(team.target) })}</strong></div>
          <div className="meter__bar"><span style={{ transform: `scaleX(${share})` }} /></div>
        </div>
        <div className="meter">
          <div className="meter__label"><span>{t("team.involved")}</span><strong className="num">{t("team.of", { a: team.involved, b: team.involvedTarget })}</strong></div>
          <div className="meter__bar"><span style={{ transform: `scaleX(${involvedShare})` }} /></div>
        </div>
        <p className="hint">{t("team.hint", { players: team.players })}</p>
      </section>
    </>
  );
}
