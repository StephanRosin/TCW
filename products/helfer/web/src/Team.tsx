import { useEffect, useState, type JSX } from "react";
import type { MemberTeam, PersonChoice } from "./api.js";
import { points } from "./format.js";

/** "Mein Team": the Hauptteam's Helferpunkte progress, per person the device knows. */
export function Team({ teams }: Readonly<{ teams: { person: PersonChoice; team: MemberTeam }[] }>): JSX.Element {
  const [index, setIndex] = useState(0);
  useEffect(() => setIndex(0), [teams.length]);
  const current = teams[index];
  if (!current) return <p className="empty">Kein Team.</p>;
  const { team } = current;
  const share = team.target > 0 ? Math.min(1, team.points / team.target) : 0;
  const involvedShare = team.involvedTarget > 0 ? Math.min(1, team.involved / team.involvedTarget) : 0;
  return (
    <>
      {teams.length > 1 && (
        <div className="tcw-theme-switch person-switch" role="group" aria-label="Person">
          {teams.map((t, i) => <button key={t.person.id} type="button" aria-pressed={i === index} onClick={() => setIndex(i)}>{t.person.label}</button>)}
        </div>
      )}
      <section className="panel team">
        <h2 className="team__name">{team.name}</h2>
        <div className="meter">
          <div className="meter__label"><span>Helferpunkte</span><strong className="num">{points(team.points)} von {points(team.target)}</strong></div>
          <div className="meter__bar"><span style={{ transform: `scaleX(${share})` }} /></div>
        </div>
        <div className="meter">
          <div className="meter__label"><span>Mitspielende, die geholfen haben</span><strong className="num">{team.involved} von {team.involvedTarget}</strong></div>
          <div className="meter__bar"><span style={{ transform: `scaleX(${involvedShare})` }} /></div>
        </div>
        <p className="hint">Es zählen bestätigte Einsätze dieser Saison, jeder Anlass einmal pro Person. Das Team hat {team.players} Spielende.</p>
      </section>
    </>
  );
}
