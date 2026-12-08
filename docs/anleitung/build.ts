// Builds one guide: fresh screenshots from synthetic data, then a short guide ("Kurzanleitung") and a
// handbook ("Handbuch") as HTML and PDF in docs/anleitung/dist/.
//   TCW_TEST_PG_URL=… node --import tsx docs/anleitung/build.ts helfer [--no-shots]
// Source: docs/anleitung/<app>/*.md in file order. Everything from "## Gut zu wissen" on, and files
// that start with "<!-- nur Handbuch -->", appear only in the handbook.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { markdownToHtml } from "./markdown.js";

const ROOT = import.meta.dirname;
const HANDBOOK_ONLY = "<!-- nur Handbuch -->";
const MORE = "## Gut zu wissen";

interface Guide { title: string; shots: (browser: import("playwright").Browser, outDir: string) => Promise<void> }

const app = process.argv[2] ?? "";
const guides: Record<string, () => Promise<Guide>> = {
  helfer: async () => ({ title: "Helfereinsätze", shots: (await import("./helfer/shots.js")).shots }),
};
if (!guides[app]) throw new Error(`Unbekannte Anleitung "${app}". Bekannt: ${Object.keys(guides).join(", ")}`);
const guide = await guides[app]!();
const source = join(ROOT, app);
const images = join(source, "bilder");
const dist = join(ROOT, "dist");
mkdirSync(images, { recursive: true });
mkdirSync(join(dist, "bilder", app), { recursive: true });

const browser = await chromium.launch();
try {
  if (!process.argv.includes("--no-shots")) await guide.shots(browser, images);

  const files = readdirSync(source).filter((f) => f.endsWith(".md")).sort();
  const parts = files.map((f) => readFileSync(join(source, f), "utf8"));
  const short = parts
    .filter((text) => !text.startsWith(HANDBOOK_ONLY))
    .map((text) => (text.includes(MORE) ? text.slice(0, text.indexOf(MORE)) : text));
  for (const image of readdirSync(images)) copyFileSync(join(images, image), join(dist, "bilder", app, image));

  const css = readFileSync(join(ROOT, "anleitung.css"), "utf8");
  const page = (kind: string, body: string[]) =>
    `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<title>${guide.title}: ${kind}</title><style>${css}</style></head><body>` +
    `<header class="cover"><p class="cover__club">TC Waidberg</p><h1 class="cover__title">${guide.title}</h1><p class="cover__kind">${kind}</p></header>` +
    body.map((text) => `<section class="task">${markdownToHtml(text).replaceAll('src="bilder/', `src="bilder/${app}/`)}</section>`).join("") +
    `</body></html>`;

  const pdfPage = await browser.newPage();
  for (const [kind, slug, body] of [["Kurzanleitung", "kurz", short], ["Handbuch", "handbuch", parts]] as const) {
    const htmlFile = resolve(dist, `${app}-${slug}.html`);
    writeFileSync(htmlFile, page(kind, [...body]));
    await pdfPage.goto(`file://${htmlFile}`, { waitUntil: "load" });
    await pdfPage.pdf({
      path: resolve(dist, `${app}-${slug}.pdf`), format: "A4", printBackground: true,
      margin: { top: "16mm", bottom: "18mm", left: "16mm", right: "16mm" },
      displayHeaderFooter: true, headerTemplate: "<span></span>",
      footerTemplate: `<div style="font: 8px sans-serif; width: 100%; text-align: center; color: #777">${guide.title} · ${kind} · Seite <span class="pageNumber"></span> von <span class="totalPages"></span></div>`,
    });
    console.log(`${app}-${slug}: ${body.length} Abschnitte`);
  }
} finally {
  await browser.close();
}
