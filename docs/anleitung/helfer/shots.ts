// Screenshots for the Helfer-Anmeldung guide: a throwaway database with synthetic people, the member app
// as tcw_member, and Playwright on a phone-sized page (German, light). Never point this at live data:
// the images are published.
import { resolve } from "node:path";
import type { Browser, Page } from "playwright";
import { currentSeason, openPgKysely, TCW_SEARCH_PATH, type TcwDb, type TcwSchema } from "@tcw/core";
import { openTestDb } from "@tcw/core/test-db";
import { deliver, tokenIn } from "@tcw/core/test-mail";
import { buildHelferApp } from "../../../products/helfer/server/src/app.js";

const PORT = 13190;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const WEB_DIST = resolve(import.meta.dirname, "../../../products/helfer/web/dist");

/** "YYYY-MM-DD" n days from today in Zurich. */
function dayFromToday(n: number): string {
  const date = new Date(Date.now() + n * 86_400_000);
  return date.toLocaleDateString("sv-SE", { timeZone: "Europe/Zurich" });
}

async function person(db: TcwDb, name: string, email: string): Promise<number> {
  const { id } = await db.insertInto("person").values({ name }).returning("id").executeTakeFirstOrThrow();
  await db.insertInto("person_email").values({ person_id: id, email }).execute();
  return id;
}

async function seed(db: TcwDb): Promise<void> {
  const season = await currentSeason(db);
  const lea = await person(db, "Lea Muster", "lea@example.test");
  await person(db, "Max Muster", "lea@example.test"); // same address: the device knows two people
  const others = [
    await person(db, "Tim Beispiel", "tim@example.test"),
    await person(db, "Nora Test", "nora@example.test"),
    await person(db, "Ana Probe", "ana@example.test"),
  ];
  const team = await db.insertInto("team").values({ gender: "Damen", category: "Aktive", liga: "2. Liga" }).returning("id").executeTakeFirstOrThrow();
  for (const id of [lea, others[1]!, others[2]!]) {
    await db.insertInto("team_assignment").values({ person_id: id, team_id: team.id, season, is_primary: true }).execute();
  }

  const event = async (name: string, points: number, day: number, shifts: Array<[string, string, string, number, number, number[]]>) => {
    const { id: eventId } = await db.insertInto("event").values({ season, name, points, visible: true }).returning("id").executeTakeFirstOrThrow();
    const { id: dayId } = await db.insertInto("event_day").values({ event_id: eventId, day: dayFromToday(day) }).returning("id").executeTakeFirstOrThrow();
    for (const [label, starts, ends, min, maxCount, people] of shifts) {
      const { id: shiftId } = await db.insertInto("shift").values({ day_id: dayId, label, starts, ends, min, max: maxCount }).returning("id").executeTakeFirstOrThrow();
      for (const personId of people) {
        const status = day < 0 ? "completed" : "registered";
        await db.insertInto("registration").values({ person_id: personId, event_id: eventId, day_id: dayId, shift_id: shiftId, status, verified: true }).execute();
      }
    }
  };
  await event("Clubturnier", 1, 5, [
    ["Bar", "09:00", "13:00", 2, 3, [others[0]!]],
    ["Grill", "11:00", "15:00", 2, 3, []],
    ["Aufräumen", "17:00", "19:00", 2, 4, [others[1]!, others[2]!]],
  ]);
  await event("Interclub-Heimspiel", 1, 60, [["Kuchenbuffet", "10:00", "14:00", 1, 2, [others[0]!]]]);
  await event("Saisoneröffnung", 2, 75, [["Apéro", "17:00", "20:00", 2, 2, [others[1]!, others[2]!]]]);
  await event("Arbeitstag Plätze", 1, -30, [["Plätze abdecken", "09:00", "12:00", 2, 6, [lea, others[1]!]]]);
}

export async function shots(browser: Browser, outDir: string): Promise<void> {
  const { db: admin, url, close } = await openTestDb(4);
  const member = openPgKysely<TcwSchema>({ connectionString: url, searchPath: TCW_SEARCH_PATH, max: 4, role: "tcw_member" });
  await seed(admin);
  const app = await buildHelferApp(
    { databaseUrl: url, origin: ORIGIN, trustedProxy: "", turnstileSecret: "", turnstileSiteKey: "", webDist: WEB_DIST },
    member,
  );
  await app.listen({ host: "127.0.0.1", port: PORT });

  const phone = { viewport: { width: 390, height: 760 }, deviceScaleFactor: 2, locale: "de-CH", colorScheme: "light" as const, hasTouch: true, isMobile: true };
  const shot = (page: Page, name: string) => page.screenshot({ path: `${outDir}/${name}.png`, animations: "disabled" });
  try {
    // Member: find an event, sign up, remember the device.
    const context = await browser.newContext(phone);
    const page = await context.newPage();
    await page.goto(ORIGIN);
    await page.getByText("Jetzt gebraucht").waitFor();
    await shot(page, "events");
    await page.getByRole("button", { name: /Clubturnier/ }).click();
    await page.getByRole("button", { name: "Schild aufhängen" }).nth(1).scrollIntoViewIfNeeded();
    await shot(page, "einsatz-offen");
    await page.getByRole("button", { name: "Schild aufhängen" }).nth(1).click();
    await page.getByLabel("E-Mail-Adresse").fill("lea@example.test");
    await shot(page, "adresse");
    await page.getByRole("button", { name: "Weiter" }).click();
    await page.getByText("Wer bist du?").waitFor();
    await shot(page, "wer-bist-du");
    await page.getByRole("button", { name: "Schild aufhängen" }).last().click();
    await page.getByText("Du bist eingetragen.").waitFor();
    await shot(page, "eingetragen");
    await page.getByRole("button", { name: "Fertig" }).click();

    // The mail link makes the device known.
    const mails = await deliver(admin, new Date());
    await page.goto(`${ORIGIN}/link/verify_device#${tokenIn(mails, "verify_device", "lea@example.test")}`);
    const confirm = page.getByRole("button", { name: "Gerät bestätigen" });
    await confirm.waitFor();
    await shot(page, "link-geraet");
    await confirm.click();
    await confirm.waitFor({ state: "detached" });
    await shot(page, "link-bestaetigt");

    await page.goto(ORIGIN);
    await page.getByRole("link", { name: "Meine Einsätze" }).or(page.getByRole("button", { name: "Meine Einsätze" })).first().click();
    await page.getByText("Kommende Einsätze").waitFor();
    await shot(page, "meine-einsaetze");
    await page.getByRole("button", { name: "Austragen" }).first().click();
    await shot(page, "austragen");
    await page.getByRole("button", { name: "Abbrechen" }).first().click();
    await page.getByText("Dieses Gerät vergessen").scrollIntoViewIfNeeded();
    await shot(page, "geraet");
    await page.getByRole("link", { name: "Mein Team" }).or(page.getByRole("button", { name: "Mein Team" })).first().click();
    await page.getByText("Helferpunkte").first().waitFor();
    await shot(page, "mein-team");
    await context.close();

    // Guest: an address the club does not know.
    const guest = await browser.newContext(phone);
    const guestPage = await guest.newPage();
    await guestPage.goto(ORIGIN);
    await guestPage.getByRole("button", { name: /Clubturnier/ }).click();
    await guestPage.getByRole("button", { name: "Schild aufhängen" }).nth(1).click();
    await guestPage.getByLabel("E-Mail-Adresse").fill("gast@example.test");
    await guestPage.getByRole("button", { name: "Weiter" }).click();
    await guestPage.getByLabel("Vorname").fill("Sam");
    await guestPage.getByLabel("Nachname").fill("Gast");
    await shot(guestPage, "gast");
    await guestPage.getByRole("button", { name: "Weiter" }).click();
    await guestPage.getByText("Schau in dein Postfach.").waitFor();
    await shot(guestPage, "postfach");
    await guest.close();
  } finally {
    await app.close();
    await member.destroy();
    await admin.destroy();
    await close();
  }
}
