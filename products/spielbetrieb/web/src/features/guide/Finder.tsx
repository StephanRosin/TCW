import { useRef, useState } from "react";
import { useCopy } from "./copy.js";
import { recommend, stringPlan, traits, type Player, type StringProfile } from "./play.js";
import { label } from "./model.js";
import { Specs, Stock } from "./Stock.js";
import strings from "./data/strings.json";

function FrameResult({ profile }: { profile: Player }) {
  const { t } = useCopy();
  const result = recommend(profile);
  return (
    <>
      <div className="rg-envelope">
        <h3>{t.range}</h3>
        <strong>
          {result.min}–{result.max} g {t.bare.toLowerCase()}
        </strong>
        <p>
          {t.categories.split(",")[profile.goal]} · SW ≤ {result.maxSw} {result.soft ? " · RA ≤ 65" : ""}
        </p>
        <p>{t.reasons.split(";")[profile.style]}</p>
        <small>{t.tip}</small>
      </div>
      <h3>{t.recommend}</h3>
      {result.top.length === 0 && <p>{t.noMatch}</p>}
      {result.top.map((r) => (
        <div key={label(r)} className="rg-pick">
          <Stock r={r} />
          <p>{t.effort.split(";")[traits(r).effort]}</p>
          <details>
            <summary>{t.technical}</summary>
            <Specs r={r} />
          </details>
        </div>
      ))}
      {result.partial.length > 0 && (
        <details>
          <summary>{t.partial}</summary>
          {result.partial.map(label).join(" · ")}
        </details>
      )}
    </>
  );
}

export const plans = [
  ["HEAD Velocity MLT", "Babolat Touch VS", "HEAD Velocity MLT"],
  ["HEAD Hawk Touch", "HEAD Hawk Touch", "Babolat Touch VS"],
  ["Solinco Hyper-G", "Solinco Hyper-G", "ReString Sync"],
  ["Prince SYNTHETIC GUT DF", "Wilson NXT", "Prince SYNTHETIC GUT DF"],
  ["Babolat RPM Blast", "Babolat RPM Blast", "Solinco Hyper-G Round"],
  ["Babolat Touch VS", "Babolat Touch VS", "Yonex POLYTOUR PRO"],
] as const;

function StringResult({ profile }: { profile: StringProfile }) {
  const { t, num } = useCopy();
  const { plan, adjustment } = stringPlan(profile);
  const [one, main, cross] = plans[plan]!;
  const describe = (name: string) => {
    const c = strings.find((cord) => cord.name === name)!;
    const target = plan === 4 || c.kind !== "poly" ? 1.3 : 1.25;
    const gauge = c.gauges.reduce((a, b) => (Math.abs(target - a) < Math.abs(target - b) ? a : b));
    return name + " · " + num(gauge, 2) + " mm";
  };
  return (
    <>
      <h3>{t.planTitles.split(";")[plan]}</h3>
      <div className="rg-split">
        <article>
          <small>{t.single}</small>
          <h3>{describe(one)}</h3>
          <p>{t.planText.split(";")[plan]}</p>
        </article>
        <article>
          <small>{t.hybridName}</small>
          <h3>
            {t.mains} · {describe(main)}
          </h3>
          <h3>
            {t.crosses} · {describe(cross)}
          </h3>
          <p>{t.hybridText.split(";")[plan]}</p>
        </article>
      </div>
      <div className="rg-envelope">
        <h3>{t.tensionLabel}</h3>
        <p>
          <b>{t.tensionAdvice.split(";")[adjustment + 1]}</b>
        </p>
        <p>{t.newString}</p>
      </div>
    </>
  );
}

export function Finder({ cords = false }: { cords?: boolean }) {
  const { t } = useCopy();
  const swing = [t.qSwing, t.aSwing, t.hSwing];
  const arm = [t.qArm, t.aArm];
  const questions = cords
    ? [[t.qString, t.aString, t.hString], swing, [t.qWear, t.aWear], [t.qFeel, t.aFeel], arm]
    : [
        [t.qLevel, t.aLevel, t.hLevel],
        [t.qStyle, t.aStyle, t.hStyle],
        swing,
        [t.qMass, [...t.massBands.split(","), t.unsure].join(";")],
        [t.qStrength, t.aStrength, t.hStrength],
        [t.qGoal, t.aGoal, t.hGoal],
        [t.qLoad, t.aLoad],
        arm,
      ];
  const [answers, setAnswers] = useState<number[]>([]);
  const root = useRef<HTMLElement>(null);
  const step = answers.length;
  const current = questions[step];
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = answers;
  function go(values: number[]) {
    setAnswers(values);
    requestAnimationFrame(() => {
      const el = root.current;
      el?.querySelector<HTMLElement>("[data-focus]")?.focus({ preventScroll: true });
      if (
        el &&
        (values.length === questions.length || el.getBoundingClientRect().top < 90 || window.innerWidth < 700)
      )
        el.scrollIntoView({ block: "start" });
    });
  }
  return (
    <section className="rg-block rg-finder" ref={root}>
      <div className="rg-heading">
        <h2>{cords ? t.stringFind : t.finder}</h2>
        <button onClick={() => document.querySelector(".rg-library")?.scrollIntoView()}>{t.more} ↓</button>
      </div>
      <div className="rg-question">
        {current ? (
          <>
            <small>
              {t.step} {step + 1} / {questions.length}
            </small>
            <progress max={questions.length} value={step + 1} aria-label={t.step} />
            <h3 tabIndex={-1} data-focus="">
              {current[0]}
            </h3>
            {current[0] === t.qMass && <p>{t.massHelp}</p>}
            <div className="rg-options">
              {current[1]!.split(";").map((entry, index) => (
                <button key={entry} onClick={() => go([...answers, index])}>
                  <span>
                    <strong>{entry}</strong>
                    {current[2] && <small>{current[2].split(";")[index]}</small>}
                  </span>
                  <span aria-hidden="true">→</span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <div className="rg-result">
            <details>
              <summary data-focus="" tabIndex={0}>
                {t.choice}
              </summary>
              <dl>
                {answers.map((value, index) => (
                  <div key={questions[index]![0]}>
                    <dt>{questions[index]![0]}</dt>
                    <dd>{questions[index]![1]!.split(";")[value]}</dd>
                  </div>
                ))}
              </dl>
            </details>
            {cords ? (
              <StringResult profile={{ goal: a, stroke: b, wear: c, feel: d, arm: e }} />
            ) : (
              <FrameResult
                profile={{ level: a, style: b, swing: c, mass: d, strength: e, goal: f, load: g, arm: h }}
              />
            )}
          </div>
        )}
        {step > 0 && (
          <div className="rg-tools">
            <button onClick={() => go(answers.slice(0, -1))}>← {t.previous}</button>
            {step > 1 && <button onClick={() => go([])}>{t.startAgain}</button>}
          </div>
        )}
      </div>
    </section>
  );
}
