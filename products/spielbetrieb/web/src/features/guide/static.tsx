import { mkdir, readdir, writeFile } from "node:fs/promises";
import { renderToStaticMarkup } from "react-dom/server";
import { LanguageContext, copy, type Language } from "./copy.js";
import { pages, Pages } from "./Pages.js";

const assets = await readdir("dist/assets");
const styles = assets.filter((file) => /^(index|Guide)-.*\.css$/.test(file));
if (styles.length < 2) throw Error("Guide: CSS fehlt");
const languages = Object.keys(copy) as Language[];
for (const lang of languages) {
  const dir = "dist/" + lang + "/guide";
  await mkdir(dir, { recursive: true });
  const t = copy[lang];
  for (const page of pages) {
    const href = (code: Language) => "/" + code + "/guide/" + page + ".html";
    const output = renderToStaticMarkup(
      <html lang={lang}>
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <title>{t[page] + " | " + t.title + " | TCW"}</title>
          <meta
            name="description"
            content={page === "pros" ? t.prosIntro : page === "physics" ? t.practiceIntro : t.principle}
          />
          {languages.map((code) => (
            <link key={code} rel="alternate" hrefLang={code} href={href(code)} />
          ))}
          {styles.map((file) => (
            <link key={file} rel="stylesheet" href={"/assets/" + file} />
          ))}
        </head>
        <body>
          <main className="container">
            <header className="rg">
              <nav>
                <a href={"/#guide" + (page === "home" ? "" : "/" + page)}>TC Waidberg · {t.guide}</a>
                {languages.map((code) => (
                  <a key={code} hrefLang={code} href={href(code)}>
                    {code.toUpperCase()}
                  </a>
                ))}
              </nav>
            </header>
            <LanguageContext.Provider value={lang}>
              <Pages page={page} print />
            </LanguageContext.Provider>
          </main>
        </body>
      </html>,
    );
    await writeFile(dir + "/" + page + ".html", "<!doctype html>" + output);
  }
}
