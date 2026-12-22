import { useState } from "react";
import rackets from "./data/rackets.json";
import strings from "./data/strings.json";
import { players, ranking } from "./data/pro-setups.json";
import { useCopy } from "./copy.js";
import { Stock, FrameDetails, Citation } from "./Stock.js";
import { stringExample, stringGroup, traits } from "./play.js";
import { kinds, label, shapes, type Racket } from "./model.js";

function Select({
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
export function Library({ cords = false, print = false }: { cords?: boolean; print?: boolean }) {
  const { t, num } = useCopy();
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState(0);
  const [band, setBand] = useState(0);
  const [filter, setFilter] = useState(0);
  const [chosen, setChosen] = useState<Racket[]>([]);
  const brands = [...new Set(rackets.map((r) => r.brand))].sort((a, b) => a.localeCompare(b));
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
      contains(c.name) &&
      (!group || stringGroup(c) === group - 1) &&
      (!filter || c.kind === kinds[filter - 1]),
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
                  {example >= 0
                    ? t.stringExamples.split(";")[example]
                    : t.cordTraits.split(";")[stringGroup(c)]}
                </p>
                <p>
                  {c.gauges.map((v) => num(v, 2)).join(" / ")} mm · {t.shape} ·{" "}
                  {c.shape === null ? t.none : t.shapes.split(",")[shapes.indexOf(c.shape)]}
                </p>
                <p>{t.types.split("/")[kinds.indexOf(c.kind)]}</p>
                {test ? (
                  <p>
                    USRSA {test.code} · Ø {num(test.diameter, 2)} mm · {t.stiff} {test.stiffness} lb/in ·{" "}
                    {t.loss} {num(test.loss, 2)} lb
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
type ProSetup = (typeof players)[number];

function ProCard({ player: p }: { player: ProSetup }) {
  const { t, num, lang } = useCopy();
  const report = p.tensionReport;
  const reference = report ?? p;
  const [m, c] = reference.kg;
  const frame = p.frame ?? p.retail;
  const brand = p.retail.split(" ")[0]!;
  const fullName = frame.toLowerCase().startsWith(brand.toLowerCase()) ? frame : brand + " " + frame;
  const stringsFor = ({ mains, crosses }: Pick<ProSetup, "mains" | "crosses">) => {
    if (!mains) return null;
    const pair = crosses && crosses !== mains ? mains + " / " + crosses : mains;
    return pair.replace("Natural Gut", t.naturalGut) + (crosses ? "" : " (" + t.mainOnly + ")");
  };
  const pair = p.combination?.join(" + ") ?? stringsFor(p);
  const tension = (factor: number) =>
    (m == null ? "" : num(m * factor)) + (c != null && c !== m ? " / " + num(c * factor) : "");
  return (
    <article className="rg-pro-line">
      <div>
        <h3>
          <span className="rg-tour" data-tour={p.tour}>
            {p.tour}
            {p.rank && " " + p.rank}
          </span>
          {p.name}
        </h3>
        <a
          href={reference.source}
          target="_blank"
          rel="noreferrer"
          title={t.verified + " " + new Date(reference.verifiedAt + "T12:00Z").toLocaleDateString(lang)}
          aria-label={t.source + " · " + p.name}
        >
          {t.source} ↗
        </a>
      </div>
      <div>
        <small>{t.rackets}</small>
        {p.frame ? fullName : fullName + " (" + t.endorsed + ")"}
      </div>
      {pair && (
        <div>
          <small>{t.strings}</small>
          <div>{pair}</div>
        </div>
      )}
      {report && (
        <div className="rg-pro-report">
          <small>{t.otherSetup}</small>
          <div>{stringsFor(report)}</div>
        </div>
      )}
      {m != null && (
        <div className="rg-pro-tension">
          <small>{t.proTension}</small>
          <b>{tension(1)} kg</b>
          <br />
          <span>{tension(2.20462)} lb</span>
        </div>
      )}
    </article>
  );
}

const tours = ["ATP", "WTA"] as const;

export function Pros({ print = false }: { print?: boolean }) {
  const { t, lang } = useCopy();
  const [tour, setTour] = useState<"all" | (typeof tours)[number]>("all");
  const visible = players.filter((p) => tour === "all" || tour === p.tour);
  const ranked = visible.filter((p) => p.rank !== null);
  const others = visible.filter((p) => p.rank === null);
  return (
    <section className="rg-block rg-pros">
      <div className="rg-tour-bar">
        <h2>
          {t.singles} ·{" "}
          <time dateTime={ranking.date}>
            {new Date(ranking.date + "T00:00Z").toLocaleDateString(lang === "de" ? "de-CH" : lang, {
              timeZone: "UTC",
            })}
          </time>
        </h2>
        {!print && (
          <div className="rg-tools" role="group" aria-label={t.pros}>
            {(["all", ...tours] as const).map((key) => (
              <button key={key} type="button" aria-pressed={tour === key} onClick={() => setTour(key)}>
                {key === "all" ? t.all : key}
              </button>
            ))}
          </div>
        )}
      </div>
      <small>{t.prosIntro}</small>
      <div className="rg-pro-line rg-pro-header" aria-hidden="true">
        <span>{t.player}</span>
        <span>{t.rackets}</span>
        <span>{t.strings}</span>
        <span>{t.proTension}</span>
      </div>
      {ranked.map((p) => (
        <ProCard key={p.name} player={p} />
      ))}
      {others.length > 0 && (
        <>
          <h2 className="rg-pro-extra">{t.morePros}</h2>
          {others.map((p) => (
            <ProCard key={p.name} player={p} />
          ))}
        </>
      )}
    </section>
  );
}
