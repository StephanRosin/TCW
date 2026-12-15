import { useState } from "react";
import rackets from "./data/rackets.json";
import strings from "./data/strings.json";
import players from "./data/pro-setups.json";
import { useCopy } from "./copy.js";
import { Stock, FrameDetails, Citation } from "./Stock.js";
import { stringExample, stringGroup, traits } from "./play.js";
import { kinds, label, shapes, type Racket } from "./model.js";

export function Select({
  title,
  options,
  value,
  set,
}: {
  title: string;
  options: string[];
  value: number;
  set: (i: number) => void;
}) {
  return (
    <label>
      {title}
      <select value={value} onChange={(e) => set(Number(e.target.value))}>
        {options.map((o, i) => (
          <option key={o} value={i}>
            {o}
          </option>
        ))}
      </select>
    </label>
  );
}
export function Slider({
  title,
  value,
  set,
  min,
  max,
  suffix = "",
  step = 1,
}: {
  title: string;
  value: number;
  min: number;
  max: number;
  set: (n: number) => void;
  suffix?: string;
  step?: number;
}) {
  const { num } = useCopy();
  return (
    <label className="rg-slider">
      {title}{" "}
      <b>
        {num(value)}
        {suffix}
      </b>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        step={step}
        onChange={(e) => set(Number(e.target.value))}
      />
    </label>
  );
}
export function Library({ cords = false, print = false }: { cords?: boolean; print?: boolean }) {
  const { t, num } = useCopy();
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState(0);
  const [band, setBand] = useState(0);
  const [filter, setFilter] = useState(0);
  const [chosen, setChosen] = useState<Racket[]>([]);
  const brands = [...new Set(rackets.map((r) => r.brand))].sort();
  const contains = (value: string) => value.toLowerCase().includes(query.trim().toLowerCase());
  const frames = rackets.filter(
    (r) =>
      contains(label(r)) &&
      (!group || traits(r).categories.includes(group - 1)) &&
      (!band || traits(r).band === band - 1) &&
      (!filter || r.brand === brands[filter - 1]),
  );
  const list = strings.filter(
    (c) =>
      contains(c.name) && (!group || stringGroup(c) === group - 1) && (!filter || c.kind === kinds[filter - 1]),
  );
  const types = t.kinds.split(",");
  return (
    <section className="rg-block rg-library">
      <h2>
        {t.library} · {cords ? list.length : frames.length}
      </h2>
      {!print && (
        <div className="rg-form">
          <Select
            title={t.class}
            options={[t.all, ...(cords ? t.cordGoals.split(";") : t.categories.split(","))]}
            value={group}
            set={setGroup}
          />
          {!cords && (
            <Select title={t.bare} options={[t.all, ...t.massBands.split(",")]} value={band} set={setBand} />
          )}
          <label>
            {t.search}
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <Select
            title={cords ? t.kind : t.brand}
            options={[t.all, ...(cords ? types.slice(0, 4) : brands)]}
            value={filter}
            set={setFilter}
          />
        </div>
      )}
      {!!chosen.length && (
        <div className="rg-comparison">
          {chosen.map((r) => (
            <section key={label(r)}>
              <button onClick={() => setChosen(chosen.filter((item) => item !== r))}>{label(r)} ×</button>
              <FrameDetails r={r} />
            </section>
          ))}
        </div>
      )}
      {!cords && <p>{t.illustration}</p>}
      {(cords ? list : frames).length === 0 && <p>{t.none}</p>}
      {cords
        ? list.map((c) => {
            const test = c.test;
            const example = stringExample(c);
            return (
              <details key={c.name}>
                <summary>
                  <b>{c.name}</b>
                  <span>
                    {t.cordGoals.split(";")[stringGroup(c)]} · {types[kinds.indexOf(c.kind)]}
                  </span>
                </summary>
                <p>
                  {example >= 0 ? t.stringExamples.split(";")[example] : t.cordTraits.split(";")[stringGroup(c)]}
                </p>
                <p>
                  {c.gauges.map((v) => num(v, 2)).join(" / ")} mm · {t.shape} ·{" "}
                  {c.shape === null ? t.none : t.shapes.split(",")[shapes.indexOf(c.shape)]}
                </p>
                <p>{t.types.split("/")[kinds.indexOf(c.kind)]}</p>
                {test ? (
                  <p>
                    USRSA {test.code} · Ø {num(test.diameter, 2)} mm · {t.stiff} {test.stiffness} lb/in · {t.loss}{" "}
                    {num(test.loss, 2)} lb
                    <br />
                    <Citation {...test} />
                  </p>
                ) : (
                  <p>
                    {t.measure} · {t.none}
                  </p>
                )}
                <p>
                  {t.price} · {c.priceSet ?? t.none} / {c.priceReel ?? t.none}
                </p>
                <Citation {...c} />{" "}
                {c.shapeSource && <Citation source={c.shapeSource} verifiedAt={c.verifiedAt} />}
              </details>
            );
          })
        : frames.map((r) => (
            <details className="rg-row" key={label(r)}>
              <summary>
                <Stock r={r} />
              </summary>
              {!print && (
                <label>
                  <input
                    type="checkbox"
                    checked={chosen.includes(r)}
                    disabled={!chosen.includes(r) && chosen.length === 4}
                    onChange={(e) =>
                      setChosen(e.target.checked ? [...chosen, r] : chosen.filter((item) => item !== r))
                    }
                  />{" "}
                  {t.select} ({chosen.length}/4)
                </label>
              )}
              <FrameDetails r={r} />
            </details>
          ))}
    </section>
  );
}
export function Pros() {
  const { t, num, lang } = useCopy();
  return (
    <section className="rg-block rg-pros">
      <small>{t.prosIntro}</small>
      <div className="rg-pro-line rg-pro-header" aria-hidden="true">
        <span>{t.player}</span>
        <span>{t.rackets}</span>
        <span>{t.strings}</span>
        <span>{t.proTension}</span>
      </div>
      {players.map((p) => {
        const [m, c] = p.kg;
        const frame = p.frame ?? p.retail;
        const brand = p.retail.split(" ")[0]!;
        const fullName = frame.toLowerCase().startsWith(brand.toLowerCase()) ? frame : brand + " " + frame;
        const tension = (factor: number) =>
          (m == null ? "" : num(m * factor)) + (c != null && c !== m ? " / " + num(c * factor) : "");
        return (
          <article className="rg-pro-line" key={p.name}>
            <div>
              <h3>{p.name}</h3>
              <a
                href={p.source}
                target="_blank"
                rel="noreferrer"
                title={t.verified + " " + new Date(p.verifiedAt + "T12:00Z").toLocaleDateString(lang)}
                aria-label={t.source + " · " + p.name}
              >
                {t.source} ↗
              </a>
            </div>
            <div>
              <small>{t.rackets}</small>
              {p.frame ? fullName : fullName + " (" + t.endorsed + ")"}
            </div>
            <div>
              <small>{t.strings}</small>
              <div>{p.crosses === p.mains ? p.mains : p.mains + " / " + p.crosses}</div>
            </div>
            {m != null && (
              <div>
                <small>{t.proTension}</small>
                <b>{tension(1)} kg</b>
                <br />
                <span>{tension(2.20462)} lb</span>
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}
