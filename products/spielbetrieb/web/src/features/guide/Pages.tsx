import { useCopy } from "./copy.js";
import { Finder } from "./Finder.js";

import { Citation } from "./Stock.js";
import { Library, Pros } from "./Catalogue.js";
import { Lab } from "./Lab.js";
import sources from "./data/sources.json";
export const pages = ["home", "rackets", "strings", "pros", "physics"] as const;
export type Page = (typeof pages)[number];
function Article({ title, text }: { title: string; text: string }) {
  return (
    <article>
      <h3>{title}</h3>
      <p>{text}</p>
    </article>
  );
}
export function Pages({ page, print = false }: { page: Page; print?: boolean }) {
  const { t, lang } = useCopy();
  const href = (id: Page) =>
    print ? "/" + lang + "/guide/" + id + ".html" : id === "home" ? "#guide" : "#guide/" + id;
  return (
    <div className="rg">
      <nav aria-label={t.title}>
        {pages.map((id) => (
          <a key={id} href={href(id)} aria-current={page === id ? "page" : undefined}>
            {t[id]}
          </a>
        ))}
      </nav>
      {page === "home" ? (
        <>
          <section className="rg-hero">
            <div>
              <h1>{t.title}</h1>
              <p>{t.lead}</p>
              <a href={href("rackets")}>
                {t.labLink} <span>↗</span>
              </a>
            </div>
            <div className="rg-showcase" aria-hidden="true">
              <img src="/guide/frames/vcore-98-16x19.webp" alt="" />
              <img src="/guide/frames/ezone-100-16x19.webp" alt="" />
            </div>
          </section>
          <div className="rg-links">
            {(["rackets", "strings", "pros"] as const).map((id, i) => (
              <a key={id} href={href(id)}>
                <small>0{i + 1}</small>
                {[t.finder, t.learn, t.pros][i]}
                <span>→</span>
              </a>
            ))}
          </div>
          <div className="rg-principle">
            <p>{t.principle}</p>
            <a href={href("physics")}>{t.physics} →</a>
          </div>
        </>
      ) : (
        <h1>{t[page]}</h1>
      )}
      {page === "rackets" && (
        <>
          {!print && <Finder />}
          <Library print={print} />
          <div className="rg-block rg-copy">
            <Article title={t.massTitle} text={t.mass} />
            <Article title={t.balanceTitle} text={t.balanceText} />
            <Article title={t.flexTitle} text={t.flex} />
            <Article title={t.test} text={t.trial} />
          </div>
        </>
      )}
      {page === "strings" && (
        <>
          {!print && <Finder cords />}
          <div className="rg-block rg-copy">
            <Article title={t.tensionTitle} text={t.tensionText} />
            <Article title={t.spinTitle} text={t.spinText} />
            <Article title={t.dtTitle} text={t.dt} />
            <Article title={t.hybridTitle} text={t.hybrid} />
          </div>
          <section className="rg-block">
            <h2>{t.kind}</h2>
            {t.kinds.split(",").map((name, i) => (
              <details key={name}>
                <summary>{name}</summary>
                {t.types.split("/")[i]}
              </details>
            ))}
          </section>
          <Library cords print={print} />
        </>
      )}
      {page === "pros" && <Pros />}
      {page === "physics" && (
        <>
          <Lab scenes={[5, 0, 2, 4, 6, 3, 1]} print={print} />
          <div className="rg-block rg-copy">
            <Article title={t.flightTitle} text={t.flight} />
            <Article title={t.spinTitle} text={t.spinText} />
            <Article title={t.tensionTitle} text={t.tensionText} />
            <Article title={t.balanceTitle} text={t.balanceText} />
          </div>
        </>
      )}
      {page !== "pros" && (
        <details className="rg-refs">
          <summary>{t.refs}</summary>
          {sources.map((s) => (
            <p key={s.name}>
              {s.name} · <Citation {...s} />
            </p>
          ))}
        </details>
      )}
    </div>
  );
}
