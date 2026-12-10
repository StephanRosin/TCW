// Builds one guide in every language: fresh screenshots from synthetic data, then a short guide and a
// handbook as HTML and PDF in docs/anleitung/dist/; the PDFs are also copied into the app (publishDir).
//   TCW_TEST_PG_URL=… node --import tsx docs/anleitung/build.ts helfer [--no-shots] [--lang de]
// Source: docs/anleitung/<app>/<lang>/*.md in file order. Everything from the "more" heading on (e.g.
// "## Gut zu wissen"), and files that start with "<!-- nur Handbuch -->", appear only in the handbook.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium, type Browser } from "playwright";
import { markdownToHtml } from "./markdown.js";

const ROOT = import.meta.dirname;
const HANDBOOK_ONLY = "<!-- nur Handbuch -->";

const WORDS = {
  de: { short: "Kurzanleitung", handbook: "Handbuch", more: "## Gut zu wissen", page: "Seite", of: "von" },
  en: { short: "Quick guide", handbook: "Handbook", more: "## Good to know", page: "Page", of: "of" },
  fr: { short: "Guide rapide", handbook: "Manuel", more: "## Bon à savoir", page: "Page", of: "sur" },
  it: { short: "Guida rapida", handbook: "Manuale", more: "## Buono a sapersi", page: "Pagina", of: "di" },
} as const;
type Lang = keyof typeof WORDS;

/** publishDir: the app serves the PDFs from there (its public folder), linked from its header. */
interface Guide { appTitleKey: string; i18nDir: string; publishDir: string; shots: (browser: Browser, outDir: string, lang: Lang) => Promise<void> }

/** French puts a non-breaking space before ? ! : ; » and after «; the sources use plain spaces. */
function typography(text: string, lang: Lang): string {
  return lang === "fr" ? text.replace(/ ([?!:;»])/g, "\u00a0$1").replace(/« /g, "«\u00a0") : text;
}

const app = process.argv[2] ?? "";
const guides: Record<string, () => Promise<Guide>> = {
  helfer: async () => ({
    appTitleKey: "app.title",
    i18nDir: resolve(ROOT, "../../products/helfer/web/public/i18n"),
    publishDir: resolve(ROOT, "../../products/helfer/web/public/anleitung"),
    shots: (await import("./helfer/shots.js")).shots,
  }),
};
if (!guides[app]) throw new Error(`Unbekannte Anleitung "${app}". Bekannt: ${Object.keys(guides).join(", ")}`);
const guide = await guides[app]!();
const langFlag = process.argv.indexOf("--lang");
const langs = (langFlag > 0 ? [process.argv[langFlag + 1]] : Object.keys(WORDS)) as Lang[];
const dist = join(ROOT, "dist");
const css = readFileSync(join(ROOT, "anleitung.css"), "utf8");

/** A PNG screenshot as JPEG, rendered by Chromium at its own size (no image library needed). */
async function toJpeg(browser: Browser, from: string, to: string): Promise<void> {
  const png = readFileSync(from);
  const page = await browser.newPage({ viewport: { width: png.readUInt32BE(16), height: png.readUInt32BE(20) } });
  try {
    await page.setContent(`<body style="margin:0"><img src="data:image/png;base64,${png.toString("base64")}"></body>`, { waitUntil: "load" });
    await page.screenshot({ path: to, type: "jpeg", quality: 82 });
  } finally {
    await page.close();
  }
}

const browser = await chromium.launch();
try {
  for (const lang of langs) {
    const words = WORDS[lang];
    const source = join(ROOT, app, lang);
    const images = join(ROOT, app, "bilder", lang);
    const title = (JSON.parse(readFileSync(join(guide.i18nDir, `${lang}.json`), "utf8")) as Record<string, string>)[guide.appTitleKey]!;
    mkdirSync(images, { recursive: true });
    mkdirSync(join(dist, "bilder", app, lang), { recursive: true });
    if (!process.argv.includes("--no-shots")) await guide.shots(browser, images, lang);
    // The PDF gets JPEG copies: the screenshots' soft background gradients make PNGs three times larger.
    await Promise.all(readdirSync(images).filter((f) => f.endsWith(".png"))
      .map((image) => toJpeg(browser, join(images, image), join(dist, "bilder", app, lang, image.replace(/\.png$/, ".jpg")))));

    const imageBase = 'src="bilder/' + app + "/" + lang + "/";
    const parts = readdirSync(source).filter((f) => f.endsWith(".md")).sort().map((f) => readFileSync(join(source, f), "utf8"));
    const short = parts
      .filter((text) => !text.startsWith(HANDBOOK_ONLY))
      .map((text) => (text.includes(words.more) ? text.slice(0, text.indexOf(words.more)) : text));
    const page = (kind: string, body: string[]) =>
      `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
      `<title>${title}: ${kind}</title><style>${css}</style></head><body>` +
      `<header class="cover"><p class="cover__club">TC Waidberg</p><h1 class="cover__title">${title}</h1><p class="cover__kind">${kind}</p></header>` +
      body.map((text) => `<section class="task">${typography(markdownToHtml(text), lang).replaceAll('src="bilder/', imageBase).replace(/(src="bilder\/[^"]+)\.png"/g, '$1.jpg"')}</section>`).join("") +
      `</body></html>`;

    mkdirSync(guide.publishDir, { recursive: true });
    const pdfPage = await browser.newPage();
    for (const [kind, slug, body] of [[words.short, "kurz", short], [words.handbook, "handbuch", parts]] as const) {
      const htmlFile = resolve(dist, `${app}-${slug}-${lang}.html`);
      writeFileSync(htmlFile, page(kind, [...body]));
      await pdfPage.goto(`file://${htmlFile}`, { waitUntil: "load" });
      await pdfPage.pdf({
        path: resolve(dist, `${app}-${slug}-${lang}.pdf`), format: "A4", printBackground: true,
        margin: { top: "16mm", bottom: "18mm", left: "16mm", right: "16mm" },
        displayHeaderFooter: true, headerTemplate: "<span></span>",
        footerTemplate: `<div style="font: 8px sans-serif; width: 100%; text-align: center; color: #777">${title} · ${kind} · ${words.page} <span class="pageNumber"></span> ${words.of} <span class="totalPages"></span></div>`,
      });
      copyFileSync(resolve(dist, `${app}-${slug}-${lang}.pdf`), join(guide.publishDir, `${slug}-${lang}.pdf`));
      console.log(`${app}-${slug}-${lang}: ${body.length}`);
    }
    await pdfPage.close();
  }
} finally {
  await browser.close();
}
