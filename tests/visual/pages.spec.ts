/**
 * Schlüsselseiten aller bestehenden Apps als Bild. Live-Quellen (SwissTennis-Resultate, Platzbelegung,
 * Webcam, Waidcup live/Order of Play) werden beim Aufnehmen (`VISUAL_RECORD=1`) als HAR gespeichert
 * und beim Vergleich daraus abgespielt; so hängt das Bild nur am Code, nicht am Tag.
 */
import { expect, test, type Page } from "@playwright/test";
import { PORTS, VISUAL_ADMIN_SESSION } from "./playwright.config";

const RECORD = process.env.VISUAL_RECORD === "1";
const LIVE_API = /\/api\/(ic|tc|courts|webcam|waidcup\/(live|order-of-play))(\/|\?|$)/;
// Fester Zeitpunkt mitten in der Datenlage der Fixture-DB, damit „heute“/„nächste“ stabil bleibt.
// Obergrenze, damit eine ausufernde Seite das Bild nicht sprengt (längste heute rund 3100 px).
const MAX_SHOT_HEIGHT = 6000;
const MAX_FIT_ATTEMPTS = 8;
const FIXED_NOW = new Date("2026-12-06T10:00:00+01:00");

interface Shot {
  name: string;
  url: string;
  theme?: string;
  /** Helferpunkte: erst nach dem Teamabgleich dieses Laufs aufnehmen (er läuft nach dem Start). */
  afterHelferSync?: boolean;
  /**
   * Nur das Fenster aufnehmen, ohne es auf Seitenhöhe zu ziehen: Das Helfer-Admin-Raster scrollt in
   * einem eigenen, fensterhohen Rahmen; beim Mitwachsen kippen dort Scrollbalken und Spaltenbreiten.
   */
  viewportOnly?: boolean;
}

const HELFER_SYNC_MAX_AGE_MS = 10 * 60_000;

async function waitForHelferSync(page: Page): Promise<void> {
  await expect
    .poll(async () => {
      const response = await page.request.get(`http://127.0.0.1:${PORTS.helferAdmin}/api/admin/daten`);
      const daten = (await response.json()) as { abgleich?: { zeit?: string; fehler?: string } | null };
      const zeit = Date.parse(daten.abgleich?.zeit ?? "");
      if (daten.abgleich?.fehler) throw new Error(`Helfer-Abgleich gescheitert: ${daten.abgleich.fehler}`);
      return Date.now() - zeit < HELFER_SYNC_MAX_AGE_MS;
    }, { timeout: 30_000 })
    .toBe(true);
}

const pub = (view: string, theme?: string): Shot => ({
  name: `public-${view}${theme ? `-${theme}` : ""}`,
  url: `http://127.0.0.1:${PORTS.public}/#${view}`,
  theme,
});
const waidcup = (view: string): Shot => ({ name: `waidcup-${view}`, url: `http://127.0.0.1:${PORTS.waidcup}/#${view}` });

const SHOTS: Shot[] = [
  // training/matches fehlen: in den Einstellungen ausgeblendet, die App zeigt dann Teams.
  ...["teams", "results", "team-challenge", "player-matches", "ratings", "tournaments", "agenda", "plaetze", "ticker", "impressum"].map((v) => pub(v)),
  pub("teams", "nacht"),
  pub("ratings", "nacht"),
  ...["location", "infos", "helpers", "brackets", "matches", "orderofplay", "live", "admin"].map(waidcup),
  { name: "admin-home", url: `http://127.0.0.1:${PORTS.admin}/` },
  { name: "helferpunkte-public", url: `http://127.0.0.1:${PORTS.helfer}/`, afterHelferSync: true },
  { name: "helferpunkte-admin", url: `http://127.0.0.1:${PORTS.helferAdmin}/admin`, afterHelferSync: true, viewportOnly: true },
];

// Die Server begrenzen auf 200 Anfragen pro Minute und Client; der Test kommt immer von 127.0.0.1.
// Er bremst sich deshalb selbst, statt das Limit der Apps für Tests aufzuweichen.
const RATE_WINDOW_MS = 60_000;
// Leaves room for one photo-heavy page (Teams) on top; at 120 the next page hit the 429.
const SAFE_REQUESTS_PER_WINDOW = 80;
const requestTimes = new Map<string, number[]>();

function recentRequests(host: string): number {
  const recent = (requestTimes.get(host) ?? []).filter((t) => Date.now() - t < RATE_WINDOW_MS);
  requestTimes.set(host, recent);
  return recent.length;
}

async function throttle(page: Page, url: string): Promise<void> {
  const host = new URL(url).host;
  await expect
    .poll(() => recentRequests(host), { timeout: RATE_WINDOW_MS + 10_000, intervals: [1_000] })
    .toBeLessThanOrEqual(SAFE_REQUESTS_PER_WINDOW);
  page.on("request", (request) => {
    const requestHost = new URL(request.url()).host;
    requestTimes.set(requestHost, [...(requestTimes.get(requestHost) ?? []), Date.now()]);
  });
}

const nextFrames = (page: Page): Promise<unknown> =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

/**
 * Fenster so hoch wie die Seite ziehen. Mehrfach, weil Teile mit der Fensterhöhe wachsen (das
 * Helfer-Admin-Raster ist `100dvh - 13rem` hoch); nach dem Resize zwei Frames abwarten, sonst sitzen
 * sticky Kopfzeilen noch alt.
 */
async function fitViewportToPage(page: Page): Promise<void> {
  for (let attempt = 0; attempt < MAX_FIT_ATTEMPTS; attempt++) {
    const height = Math.min(await page.evaluate(() => document.documentElement.scrollHeight), MAX_SHOT_HEIGHT);
    if (height === page.viewportSize()?.height) return;
    await page.setViewportSize({ width: page.viewportSize()?.width ?? 0, height });
    await nextFrames(page);
  }
}

async function prepare(page: Page, shot: Shot, projectName: string): Promise<void> {
  await throttle(page, shot.url);
  await page.clock.setFixedTime(FIXED_NOW);
  await page.addInitScript((theme) => {
    localStorage.setItem("tcw_language", "de");
    localStorage.setItem("tcw-layout", "classic");
    if (theme) localStorage.setItem("tcw-theme", theme);
  }, shot.theme ?? null);
  await page.routeFromHAR(`${import.meta.dirname}/__baseline__/har/${projectName}/${shot.name}.har`, {
    url: LIVE_API,
    update: RECORD,
    updateContent: "embed",
    notFound: "abort",
  });
  // Eingebettete Fremdseiten (Google-Karte) nie laden; sie wären nie gleich.
  await page.route(/^https:\/\/(www\.)?google\./, (route) => route.abort());
}

for (const shot of SHOTS) {
  test(shot.name, async ({ page }, testInfo) => {
    if (shot.afterHelferSync) await waitForHelferSync(page);
    await prepare(page, shot, testInfo.project.name);
    // The admin needs a login; the cookie of the seeded session (http origin: no __Host- prefix).
    await page.context().addCookies([{ name: "tcw_admin", value: VISUAL_ADMIN_SESSION, url: `http://127.0.0.1:${PORTS.admin}` }]);
    // A 429, a 5xx or a HAR miss must fail the shot, not end up in the baseline.
    const failed: string[] = [];
    page.on("response", (response) => {
      if (response.status() >= 400) failed.push(`${response.status()} ${response.url()}`);
    });
    // A HAR miss aborts the request (notFound: "abort") instead of answering with an error status.
    page.on("requestfailed", (request) => {
      if (LIVE_API.test(request.url())) failed.push(`abgebrochen ${request.url()}`);
    });
    await page.goto(shot.url);
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => document.fonts.ready);
    await expect(page.getByText(/^(Lädt|Laden)/)).toHaveCount(0);
    // Zeitpunkt des Helfer-Abgleichs („Stand …“) ändert sich mit jedem Lauf; Datum und Uhrzeit
    // nullen statt maskieren, weil schon die Breite der Uhrzeit das Bild verschiebt.
    await page.locator("details.klappe > summary .leise").evaluateAll((elements) => {
      const zeitpunkt = /\d{1,2}\.\d{1,2}\.\d{2,4}|\d{1,2}:\d{2}/g;
      for (const element of elements) {
        element.textContent = (element.textContent ?? "").replace(zeitpunkt, (match) => match.replace(/\d/g, "0"));
      }
    });
    // Ganzseitige Bilder setzen fixierte Kopf- und Fusszeilen je nach Scroll-Zeitpunkt an andere Stellen.
    // Deshalb das Fenster auf die volle Seitenhöhe ziehen und dann ohne Scrollen aufnehmen.
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    if (!shot.viewportOnly) await fitViewportToPage(page);
    await page.evaluate(() => document.fonts.ready);
    expect(failed, "Anfragen mit Fehlerstatus").toEqual([]);
    await expect(page).toHaveScreenshot(`${shot.name}.png`, {
      mask: [page.locator("iframe"), page.locator("canvas")],
    });
  });
}
