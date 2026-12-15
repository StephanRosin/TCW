import { useCopy } from "./copy.js";
import { label, pointsHL, type Racket } from "./model.js";
import { traits, variant } from "./play.js";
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
export function Specs({ r }: { r: Racket }) {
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

export function Stock({ r }: { r: Racket }) {
  const { t } = useCopy();
  const tr = traits(r);
  return (
    <div className="rg-stock">
      <img loading="lazy" alt="" src={tr.picture} width="1280" height="560" />
      <div>
        <small>{tr.categories.map((axis) => t.categories.split(",")[axis]).join(" · ")}</small>
        <h3>{label(r)}</h3>
        <b>
          {r.altWeight ? r.altWeight + "–" : ""}
          {r.unstrung} g {t.bare.toLowerCase()}
        </b>
        <p>
          {t[tr.copyKey]} {t.variants.split(";")[variant(r)]}
        </p>
      </div>
    </div>
  );
}

export function FrameDetails({ r }: { r: Racket }) {
  const { t } = useCopy();
  return (
    <>
      <p>{t.effort.split(";")[traits(r).effort]}</p>
      <Specs r={r} />
    </>
  );
}
