import { useState } from "react";
import rackets from "./data/rackets.json";
import strings from "./data/strings.json";
import players from "./data/pro-setups.json";
import { useCopy } from "./copy.js";
import { defaultProfile, envelope, kinds, label, pointsHL, shapes, type Racket } from "./model.js";

export function Citation({ source, verifiedAt }: { source: string; verifiedAt: string }) {
  const { t, lang } = useCopy();
  return (
    <small>
      <a href={source} target="_blank" rel="noreferrer">
        {new URL(source).hostname.replace(/^www\./, "")}
      </a>{" "}
      · {t.verified} {new Date(verifiedAt + "T12:00Z").toLocaleDateString(lang)}
    </small>
  );
}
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
export function Finder() {
  const { t } = useCopy();
  const [p, set] = useState(defaultProfile);
  const result = envelope(p);
  return (
    <section className="rg-block">
      <h2>{t.finder}</h2>
      <div className="rg-split">
        <div className="rg-form">
          <Select
            title={t.level}
            options={t.levels.split(",")}
            value={p.level}
            set={(level) => set({ ...p, level })}
          />
          <Select
            title={t.swing}
            options={t.swings.split(",")}
            value={p.swing}
            set={(swing) => set({ ...p, swing })}
          />
          <Select
            title={t.priority}
            options={t.priorities.split(",")}
            value={p.priority}
            set={(priority) => set({ ...p, priority })}
          />
          <Slider title={t.volume} min={1} max={15} value={p.volume} set={(volume) => set({ ...p, volume })} />
          {(["arm", "limit"] as const).map((key) => (
            <label key={key}>
              <input type="checkbox" checked={p[key]} onChange={(e) => set({ ...p, [key]: e.target.checked })} />{" "}
              {t[key]}
            </label>
          ))}
        </div>
        <div className="rg-envelope" aria-live="polite">
          <h3>{t.range}</h3>
          <strong>
            {result.min}–{result.cap} g · SW {result.swMin}–{result.swMax}
          </strong>
          <p>
            {t.bare} (g) · {t.balance} ({t.weight}) 310–{result.maxBalance} mm · RA ≤ {result.ra} · ≥{" "}
            {result.minHead} in²
          </p>
          <b>{result.allowed.join(" / ")}</b>
          <p>{t.tip}</p>
        </div>
      </div>
      <details open>
        <summary>
          {t.matches} ({result.matches.length})
        </summary>
        {result.matches.length ? result.matches.map(label).join(" · ") : t.noMatch}
      </details>
      {result.partial.length > 0 && (
        <details>
          <summary>
            {t.partial} ({result.partial.length})
          </summary>
          {result.partial.map(label).join(" · ")}
        </details>
      )}
    </section>
  );
}
function Specs({ r }: { r: Racket }) {
  const { t, num } = useCopy();
  const pt = r.balance === null ? null : pointsHL(r.length, r.balance);
  const pairs = [
    [t.bare, (r.altWeight ? r.altWeight + "–" : "") + r.unstrung + " g"],
    [t.weight, r.weight && r.weight + " g"],
    [t.balance + " · " + t.bare, r.bareBalance && r.bareBalance + " mm"],
    [
      t.balance + " · " + t.weight,
      pt !== null ? r.balance + " mm · " + num(Math.abs(pt)) + (pt >= 0 ? " HL" : " HH") : null,
    ],
    ["SW / TW (kg·cm²)", r.sw && r.sw + " / " + (r.tw === null ? t.none : num(r.tw))],
    ["RA", r.ra],
    [t.head, num(r.head * 6.4516, 0) + " cm² (" + r.head + " in²)"],
    [t.pattern, r.pattern],
    [t.length, num(r.length) + " mm (" + num(r.length / 25.4) + " in)"],
    [t.beam, r.beam && r.beam + " mm"],
    [t.price, r.price],
  ];
  return (
    <div>
      <dl>
        {pairs.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v ?? t.none}</dd>
          </div>
        ))}
      </dl>
      <Citation {...r} />
      {r.lab && (
        <div>
          {t.measure} · <Citation source={r.lab} verifiedAt={r.verifiedAt} />
        </div>
      )}
      {r.altSource && <Citation source={r.altSource} verifiedAt={r.verifiedAt} />}
    </div>
  );
}

export function Library({ cords = false, print = false }: { cords?: boolean; print?: boolean }) {
  const { t, num } = useCopy();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState(0);
  const [chosen, setChosen] = useState<Racket[]>([]);
  const brands = [...new Set(rackets.map((r) => r.brand))].sort();
  const contains = (value: string) => value.toLowerCase().includes(query.trim().toLowerCase());
  const frames = rackets.filter((r) => contains(label(r)) && (!filter || r.brand === brands[filter - 1]));
  const list = strings.filter((c) => contains(c.name) && (!filter || c.kind === kinds[filter - 1]));
  const types = t.kinds.split(",");
  return (
    <section className="rg-block">
      <h2>
        {t.library} · {cords ? list.length : frames.length}
      </h2>
      {!print && (
        <div className="rg-form">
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
              <Specs r={r} />
            </section>
          ))}
        </div>
      )}
      {!cords && (
        <p>
          {t.bare} (g) · {t.weight} (SW, RA) · {t.pattern}
        </p>
      )}
      {(cords ? list : frames).length === 0 && <p>{t.none}</p>}
      {cords
        ? list.map((c) => {
            const test = c.test;
            return (
              <details key={c.name}>
                <summary>
                  <b>{c.name}</b>
                  <span>
                    {types[kinds.indexOf(c.kind)]} · {c.gauges.map((v) => num(v, 2)).join(" / ")} mm
                  </span>
                </summary>
                <p>
                  {t.shape} · {c.shape === null ? t.none : t.shapes.split(",")[shapes.indexOf(c.shape)]}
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
            <details key={label(r)}>
              <summary>
                <b>{label(r)}</b>
                <span>
                  {r.altWeight ? r.altWeight + "–" : ""}
                  {r.unstrung} g · SW {r.sw ?? "–"} · RA {r.ra ?? "–"} · {r.pattern}
                </span>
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
              <Specs r={r} />
            </details>
          ))}
    </section>
  );
}
export function Pros() {
  const { t, kg } = useCopy();
  const tension = (values: (number | null)[]) =>
    values.flatMap((v) => (v === null ? [] : [kg(v)])).join(" / ") || t.none;
  return (
    <section className="rg-block">
      <p>{t.prosIntro}</p>
      <aside className="rg-envelope">
        <h2>{t.extreme}</h2>
        <p>{t.story}</p>
        <Citation {...players[0]!.alternate!} />
      </aside>
      <p>
        {t.player} · {t.endorsed} · {t.mains} / {t.crosses}
      </p>
      {players.map((p) => (
        <details key={p.name}>
          <summary>
            <b>{p.name}</b>
            <span>{p.retail}</span>
            <span>{tension(p.kg)}</span>
          </summary>
          <h3>{p.name}</h3>
          <p>
            {t.actual} · {p.frame ?? t.none}
          </p>
          <p>
            {t.weight} · {p.weight ? p.weight + " g · " + p.balance + " mm · SW " + p.sw : t.none}
          </p>
          <p>
            {t.mains} · {p.mains}
            <br />
            {t.crosses} · {p.crosses}
          </p>
          <Citation {...p} />
          {p.alternate && (
            <p>
              {t.other} · {p.alternate.strings} {p.alternate.kg.length > 0 && tension(p.alternate.kg)}
              <br />
              <Citation {...p.alternate} />
            </p>
          )}
        </details>
      ))}
    </section>
  );
}
