import { useCopy } from "./copy.js";
import rackets from "./data/rackets.json";
import { label } from "./model.js";

// Keep these keys stable when changing the order of the on-court checks.
const situations = ["long", "short", "spin", "breaks", "late", "twist"] as const;
type Situation = (typeof situations)[number];

function Cue({ kind }: { kind: Situation }) {
  const out = kind === "long";
  return (
    <svg
      className="rg-cue"
      viewBox="0 0 54 40"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {kind === "short" || out ? (
        <>
          <path d="M3 32H51M17 32V22M42 36V28" />
          <path d={out ? "M3 18Q25 -5 49 31" : "M3 18Q18 1 30 31"} />
          <circle cx={out ? 49 : 30} cy="31" r="3" />
        </>
      ) : kind === "spin" ? (
        <>
          <circle cx="27" cy="20" r="10" />
          <path d="M18 16Q27 20 23 29M31 11Q27 20 36 24" />
          <path d="M11 20A16 16 0 0 1 42 14L36 12M42 14L43 7M43 20A16 16 0 0 1 12 26L18 28M12 26L11 33" />
        </>
      ) : kind === "breaks" ? (
        <>
          <path d="M13 5V35M22 5V35M40 5V35M9 10H44M9 20H44M9 30H44" />
          <path d="M31 4V10L27 16M35 23L31 30V36" />
        </>
      ) : kind === "late" ? (
        <>
          <circle cx="29" cy="22" r="13" />
          <path d="M25 4H33M29 4V9M40 8L43 11M29 14V22L35 25M6 16H11M3 22H10M6 28H11" />
        </>
      ) : (
        <>
          <ellipse cx="27" cy="15" rx="9" ry="12" />
          <path d="M20 23L27 31L34 23M27 31V37M13 14Q1 23 16 26L13 21M41 26Q53 17 38 14L41 19" />
          <circle cx="32" cy="12" r="2.7" />
        </>
      )}
    </svg>
  );
}

const pairs = {
  late: ["Gravity MP 2025", "Gravity MP L 2025"],
  twist: ["Speed MP L 2026", "Pure Aero Team 2026"],
};

function FramePair({ kind }: { kind: keyof typeof pairs }) {
  const { t, num } = useCopy();
  const samples = pairs[kind].map((model) => rackets.find((r) => r.model === model));
  return (
    <div className="rg-frame-pair">
      <table>
        <thead>
          <tr>
            <th scope="col">{t.rackets}</th>
            <th scope="col" aria-label={t.bare}>
              g
            </th>
            <th scope="col">SW</th>
            <th scope="col">TW</th>
          </tr>
        </thead>
        <tbody>
          {samples.map(
            (r) =>
              r && (
                <tr key={r.model}>
                  <th scope="row">{label(r)}</th>
                  <td>{r.unstrung}</td>
                  <td>{r.sw ?? t.none}</td>
                  <td>{r.tw == null ? t.none : num(r.tw)}</td>
                </tr>
              ),
          )}
        </tbody>
      </table>
      <small>
        {t.sampleNote}{" "}
        {samples[0]?.lab && (
          <a href={samples[0].lab} target="_blank" rel="noreferrer">
            {t.source} ↗
          </a>
        )}
      </small>
    </div>
  );
}

export function Practice({ rackets: racketsHref, strings }: { rackets: string; strings: string }) {
  const { t } = useCopy();
  return (
    <section className="rg-block rg-practice">
      <p>{t.practiceIntro}</p>
      {situations.map((kind) => {
        const item = t.practice[kind];
        const frame = kind === "late" || kind === "twist";
        return (
          <details key={kind} className="rg-case">
            <summary>
              <Cue kind={kind} />
              <b>{item.problem}</b>
              <span>{item.action}</span>
            </summary>
            <div className="rg-check">
              {frame && <FramePair kind={kind} />}
              <div>
                <h2>{t.test}</h2>
                <p>{item.test}</p>
                <a href={frame ? racketsHref : strings}>{frame ? t.finder : t.learn} →</a>
              </div>
              <div>
                <h2>{t.evaluation}</h2>
                <p>{item.reason}</p>
              </div>
            </div>
          </details>
        );
      })}
    </section>
  );
}
