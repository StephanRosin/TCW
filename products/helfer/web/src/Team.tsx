import { useEffect, useState, type JSX } from "react";
import type { MemberTeam, PersonChoice } from "./api.js";
import { useI18n } from "@tcw/tournament-ui";
import { useFormat } from "./format.js";

const shareOf = (value: number, target: number): number => (target > 0 ? Math.min(1, value / target) : 0);

/** Points against the goal; the forecast (firm sign-ups still to come) extends the bar in a lighter shade. */
export function PointsMeter({ team }: Readonly<{ team: MemberTeam }>): JSX.Element {
  const { t } = useI18n();
  const { points } = useFormat();
  const ahead = team.forecast > team.points;
  return (
    <div className="meter">
      <div className="meter__label"><span>{t("team.points")}</span><strong className="num">{t("team.of", { a: points(team.points), b: points(team.target) })}</strong></div>
      <div className="meter__bar">
        {ahead && <span className="meter__forecast" style={{ transform: `scaleX(${shareOf(team.forecast, team.target)})` }} />}
        <span style={{ transform: `scaleX(${shareOf(team.points, team.target)})` }} />
      </div>
      {ahead && <p className="meter__note">{t("team.forecast", { n: points(team.forecast) })}</p>}
    </div>
  );
}

/** "Mein Team": the Hauptteam's Helferpunkte progress, per person the device knows. */
export function Team({ teams }: Readonly<{ teams: { person: PersonChoice; team: MemberTeam }[] }>): JSX.Element {
  const { t, translateKnown } = useI18n();
  const [index, setIndex] = useState(0);
  useEffect(() => setIndex(0), [teams.length]);
  const current = teams[index];
  if (!current) return <p className="empty">{t("team.none")}</p>;
  const { team } = current;
  const involvedShare = shareOf(team.involved, team.involvedTarget);
  return (
    <>
      {teams.length > 1 && (
        <div className="tcw-theme-switch person-switch" role="group" aria-label={t("team.person")}>
          {teams.map((t, i) => <button key={t.person.id} type="button" aria-pressed={i === index} onClick={() => setIndex(i)}>{t.person.label}</button>)}
        </div>
      )}
      <section className="panel team">
        <h2 className="team__name">{translateKnown(team.name)}</h2>
        <PointsMeter team={team} />
        <div className="meter">
          <div className="meter__label"><span>{t("team.involved")}</span><strong className="num">{t("team.of", { a: team.involved, b: team.involvedTarget })}</strong></div>
          <div className="meter__bar"><span style={{ transform: `scaleX(${involvedShare})` }} /></div>
        </div>
        <p className="hint">{t("team.hint", { players: team.players })}</p>
      </section>
    </>
  );
}
