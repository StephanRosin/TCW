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
export function Team({ teams, loading = false, stale = false, onRetry }: Readonly<{
  teams: { person: PersonChoice; team: MemberTeam }[]; loading?: boolean; stale?: boolean; onRetry?: () => void;
}>): JSX.Element {
  const { t, tp, translateKnown } = useI18n();
  const [index, setIndex] = useState(0);
  useEffect(() => setIndex(0), [teams.length]);
  const current = teams[index];
  if (!current && stale) {
    return (
      <div className="msg msg--error" role="alert">
        {t("team.stale")} {onRetry && <button type="button" className="tcw-btn" onClick={onRetry}>{t("signup.checkRetry")}</button>}
      </div>
    );
  }
  if (!current) return <p className="empty">{t("team.none")}</p>;
  const { team } = current;
  const involvedShare = shareOf(team.involved, team.involvedTarget);
  return (
    <>
      {stale && (
        <div className="msg msg--error" role="alert">
          {t("team.stale")}{" "}
          {onRetry && <button type="button" className="tcw-btn" onClick={onRetry}>{t("signup.checkRetry")}</button>}
        </div>
      )}
      {teams.length > 1 && (
        <div className="tcw-theme-switch person-switch" role="group" aria-label={t("team.person")}>
          {teams.map((entry, i) => <button key={entry.person.id} type="button" aria-pressed={i === index} onClick={() => setIndex(i)}>{entry.person.label}</button>)}
        </div>
      )}
      <section className="panel team" aria-busy={loading}>
        <h2 className="team__name">{translateKnown(team.name)}</h2>
        {loading ? <div className="skeleton" aria-busy="true" /> : (
          <>
            <PointsMeter team={team} />
            <div className="meter">
              <div className="meter__label"><span>{t("team.involved")}</span><strong className="num">{t("team.of", { a: team.involved, b: team.involvedTarget })}</strong></div>
              <div className="meter__bar"><span style={{ transform: `scaleX(${involvedShare})` }} /></div>
              <p className="meter__note">{tp("team.involvedSummary", team.involved, { target: team.involvedTarget, players: team.players })}</p>
            </div>
            <p className="hint">{t("team.hint", { players: team.players })}</p>
          </>
        )}
      </section>
    </>
  );
}
