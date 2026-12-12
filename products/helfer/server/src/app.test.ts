// Member app end to end, as its own login tcw_member (a missing grant fails here, not live). Synthetic data.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { sql } from "kysely";
import { auswerten } from "@tcw/shared";
import { helferpunkteDaten, openPgKysely, TCW_SEARCH_PATH, type TcwDb, type TcwSchema } from "@tcw/core";
import { openTestDb } from "@tcw/core/test-db";
import { deliver, tokenIn } from "@tcw/core/test-mail";
import { buildHelferApp } from "./app.js";

const ORIGIN = "http://helfer.local";
const NOW = new Date("2027-06-01T08:00:00Z");

interface Ctx { app: FastifyInstance; admin: TcwDb; url: string; shiftId: number; leaId: number; teamId: number }

async function withApp(run: (ctx: Ctx) => Promise<void>): Promise<void> {
  const { db: admin, url, close } = await openTestDb(2);
  const member = openPgKysely<TcwSchema>({ connectionString: url, searchPath: TCW_SEARCH_PATH, max: 4, role: "tcw_member" });
  const app = await buildHelferApp(
    { databaseUrl: url, origin: ORIGIN, trustedProxy: "", turnstileSecret: "", turnstileSiteKey: "", webDist: "/nonexistent", now: () => NOW },
    member,
  );
  try {
    const { id: eventId } = await admin.insertInto("event").values({ season: 2027, name: "Clubturnier", points: 1, visible: true }).returning("id").executeTakeFirstOrThrow();
    const { id: dayId } = await admin.insertInto("event_day").values({ event_id: eventId, day: "2027-06-12" }).returning("id").executeTakeFirstOrThrow();
    const { id: shiftId } = await admin.insertInto("shift").values({ day_id: dayId, label: "Bar", starts: "09:00", ends: "13:00", min: 1, max: 2 }).returning("id").executeTakeFirstOrThrow();
    const { id: leaId } = await admin.insertInto("person").values({ name: "Lea Muster" }).returning("id").executeTakeFirstOrThrow();
    await admin.insertInto("person_email").values({ person_id: leaId, email: "lea@example.test" }).execute();
    const team = await admin.insertInto("team").values({ gender: "Damen", category: "Aktive", liga: "2. Liga" }).returning("id").executeTakeFirstOrThrow();
    await admin.insertInto("team_assignment").values({ person_id: leaId, team_id: team.id, season: 2027, is_primary: true }).execute();
    // The Helferpunkte page's own settings (only its login and the owner write them), with a goal that
    // differs from the standard rules (12 for 4 singles).
    const owner = openPgKysely<TcwSchema>({ connectionString: url, searchPath: TCW_SEARCH_PATH, max: 1 });
    try {
      await sql`INSERT INTO helferpunkte.teams (name, einzel, sortierung, extern_id) VALUES ('Damen Aktiv 2. Liga', 4, 1, ${team.id})`.execute(owner);
      await sql`INSERT INTO helferpunkte.einstellungen (schluessel, wert) VALUES ('saison', '2027'),
        ('regeln', '{"basisZiel":12,"basisEinzel":4,"beteiligungProzent":70}'), ('abgleich', '{"neuAngelegt":["Name"]}')`.execute(owner);
    } finally {
      await owner.destroy();
    }
    await run({ app, admin, url, shiftId, leaId, teamId: team.id });
  } finally {
    await app.close();
    await admin.destroy();
    await close();
  }
}

const post = (app: FastifyInstance, url: string, payload: object, cookie?: string): Promise<LightMyRequestResponse> =>
  app.inject({ method: "POST", url, payload, headers: { origin: ORIGIN, ...(cookie ? { cookie } : {}) } });
const get = (app: FastifyInstance, url: string, cookie?: string): Promise<LightMyRequestResponse> =>
  app.inject({ method: "GET", url, headers: cookie ? { cookie } : {} });
const cookieOf = (res: LightMyRequestResponse): string => String(res.headers["set-cookie"]).split(";")[0]!;

test("member: lookup, sign-up, verify the device, Meine Einsätze, Mein Team, cancel, forget", async () => {
  await withApp(async ({ app, admin, url, shiftId, leaId, teamId }) => {
    const events = (await get(app, "/api/events")).json();
    assert.deepEqual(events.persons, []);
    assert.equal(events.events[0].days[0].shifts[0].taken, 0);

    assert.equal((await app.inject({ method: "POST", url: "/api/lookup", payload: { email: "lea@example.test" } })).statusCode, 403, "no Origin: CSRF");
    const lookup = (await post(app, "/api/lookup", { email: " Lea@Example.test " })).json();
    assert.deepEqual(lookup.persons, [{ id: leaId, label: "Lea M." }]);

    const signup = await post(app, "/api/signup", { personId: leaId, shiftId, email: "lea@example.test", remember: true });
    assert.equal(signup.statusCode, 200, signup.body);
    assert.deepEqual(signup.json(), { status: "registered", verifyMail: true });
    assert.equal((await post(app, "/api/signup", { personId: leaId, shiftId, email: "fremd@example.test" })).statusCode, 400);

    const mails = await deliver(admin, NOW);
    const manage = (await post(app, "/api/link/inspect", { purpose: "manage", token: tokenIn(mails, "manage") })).json();
    assert.equal(manage.registration.status, "registered");
    assert.equal(manage.registration.cancellable, true);

    const verify = await post(app, "/api/link/redeem", { purpose: "verify_device", token: tokenIn(mails, "verify_device") });
    assert.equal(verify.json().ok, true);
    const cookie = cookieOf(verify);
    assert.match(String(verify.headers["set-cookie"]), /HttpOnly; SameSite=Lax; Max-Age=31536000/);

    const mine = (await get(app, "/api/events", cookie)).json();
    assert.deepEqual(mine.events[0].days[0].shifts[0].mine, [{ personId: leaId, status: "registered" }]);
    assert.equal(mine.events[0].days[0].shifts[0].taken, 1);
    const my = (await get(app, "/api/my", cookie)).json();
    assert.equal(my.registrations.length, 1);
    // Team sums only: the firm sign-up counts for the forecast, no teammate ids or names.
    assert.equal(my.teams.length, 1);
    assert.deepEqual(Object.keys(my.teams[0]).sort(), ["forecast", "id", "involved", "involvedTarget", "name", "players", "points", "target"]);
    assert.deepEqual([my.teams[0].points, my.teams[0].forecast], [0, 1]);
    const team = (await get(app, `/api/team/${leaId}`, cookie)).json().team;
    assert.deepEqual([team.points, team.forecast, team.target], [0, 1, 12], "the Helferpunkte page's rules, not the standard");
    // Same numbers as the Helferpunkte page, loaded by its own login.
    const page = openPgKysely<TcwSchema>({ connectionString: url, searchPath: TCW_SEARCH_PATH, max: 1, role: "tcw_helfer" });
    try {
      const [stand] = auswerten(await helferpunkteDaten(page, NOW)).teams;
      assert.deepEqual(team, { id: stand!.teamId, name: stand!.name, points: stand!.punkte, forecast: stand!.prognose, target: stand!.ziel,
        players: stand!.spieler, involved: stand!.beteiligte, involvedTarget: stand!.zielBeteiligte });
    } finally {
      await page.destroy();
    }

    // Family on one device: a teammate shows the team once, a person without a team adds none.
    const { device_id: deviceId } = await admin.selectFrom("device_person").select("device_id").where("person_id", "=", leaId).executeTakeFirstOrThrow();
    const { id: sister } = await admin.insertInto("person").values({ name: "Mia Muster" }).returning("id").executeTakeFirstOrThrow();
    const { id: parent } = await admin.insertInto("person").values({ name: "Eva Muster" }).returning("id").executeTakeFirstOrThrow();
    await admin.insertInto("team_assignment").values({ person_id: sister, team_id: teamId, season: 2027, is_primary: true }).execute();
    await admin.insertInto("device_person").values([sister, parent].map((person_id) => ({ device_id: deviceId, person_id, verified_at: NOW }))).execute();
    const family = (await get(app, "/api/my", cookie)).json();
    assert.deepEqual([family.persons.length, family.teams.length, family.teams[0].players], [3, 1, 2]);
    await admin.deleteFrom("device_person").where("device_id", "=", deviceId).where("person_id", "!=", parent).execute();
    assert.deepEqual((await get(app, "/api/my", cookie)).json().teams, [], "no IC player on the device: no points");
    await admin.insertInto("device_person").values({ device_id: deviceId, person_id: leaId, verified_at: NOW }).execute();
    await admin.deleteFrom("device_person").where("person_id", "=", parent).execute();
    await admin.deleteFrom("team_assignment").where("person_id", "=", sister).execute();
    assert.ok(team.target > 0 && team.players === 1 && team.involvedTarget === 1);
    assert.equal((await get(app, `/api/team/${leaId}`)).statusCode, 400, "no device: no team");

    // Calendar: 09:00–13:00 Zurich summer time is 07:00–11:00 UTC; only for this device.
    assert.deepEqual(my.registrations[0].shift, { label: "Bar", starts: "09:00", ends: "13:00", startsAt: "2027-06-12T07:00:00.000Z", endsAt: "2027-06-12T11:00:00.000Z" });
    const ics = await get(app, `/api/my/calendar/${my.registrations[0].id}`, cookie);
    assert.equal(ics.statusCode, 200, ics.body);
    assert.match(String(ics.headers["content-type"]), /^text\/calendar/);
    assert.match(ics.body, /\r\nDTSTART:20270612T070000Z\r\nDTEND:20270612T110000Z\r\nSUMMARY:Clubturnier: Bar\r\n/);
    assert.equal((await get(app, `/api/my/calendar/${my.registrations[0].id}`)).statusCode, 404, "no device: no calendar");
    assert.equal((await get(app, "/api/my/calendar/abc", cookie)).statusCode, 400);

    assert.equal((await post(app, "/api/my/cancel", { registrationId: my.registrations[0].id })).statusCode, 400, "no device: no cancel");
    assert.equal((await post(app, "/api/my/cancel", { registrationId: my.registrations[0].id }, cookie)).statusCode, 200);
    const status = await admin.selectFrom("registration").select("status").executeTakeFirstOrThrow();
    assert.equal(status.status, "cancelled");

    const forget = await post(app, "/api/forget", {}, cookie);
    assert.match(String(forget.headers["set-cookie"]), /Max-Age=0/);
    assert.deepEqual((await get(app, "/api/my", cookie)).json().persons, []);
  });
});

test("guest: form, verification link, the device knows the guest; 'Das war ich nicht' from the mail", async () => {
  await withApp(async ({ app, admin, shiftId, leaId }) => {
    const start = (await post(app, "/api/guest", { firstName: "Gina", lastName: "Gast", email: "gina@example.test", shiftId })).json();
    assert.deepEqual(start.choices, []);
    // Nobody of that name: the start mails the link itself; the client must not send it again.
    const mails = await deliver(admin, NOW);
    assert.equal(mails.filter((m) => m.to === "gina@example.test").length, 1);
    const token = tokenIn(mails, "guest_verify");
    assert.deepEqual((await post(app, "/api/link/inspect", { purpose: "guest_verify", token })).json(), {
      valid: true, label: null, preview: { event: "Clubturnier", day: "2027-06-12", shift: { label: "Bar", starts: "09:00", ends: "13:00" }, availability: null },
    });
    const done = await post(app, "/api/link/redeem", { purpose: "guest_verify", token });
    assert.equal(done.json().ok, true, done.body);
    assert.deepEqual(done.json().signup, { status: "registered" });
    assert.equal((await get(app, "/api/my", cookieOf(done))).json().persons[0].label, "Gina G.");
    assert.equal((await post(app, "/api/link/inspect", { purpose: "guest_verify", token })).json().valid, false, "used guest link hides details");
    assert.equal((await post(app, "/api/link/redeem", { purpose: "guest_verify", token })).json().ok, false, "single use");

    // Lea signs up without a device; the confirmation carries "Das war ich nicht".
    await post(app, "/api/signup", { personId: leaId, shiftId, email: "lea@example.test" });
    const notMe = tokenIn(await deliver(admin, NOW), "not_me");
    assert.equal((await post(app, "/api/link/inspect", { purpose: "not_me", token: notMe })).json().label, "Lea M.");
    assert.equal((await post(app, "/api/link/redeem", { purpose: "not_me", token: notMe })).json().ok, true);
    const lea = await admin.selectFrom("registration").select("status").where("person_id", "=", leaId).executeTakeFirstOrThrow();
    assert.equal(lea.status, "cancelled");
  });
});

test("language: mails follow the language the app sends; anything else is German; a guest takes the form's language", async () => {
  await withApp(async ({ app, admin, shiftId, leaId }) => {
    const language = async (id: number) => (await admin.selectFrom("person").select("language").where("id", "=", id).executeTakeFirstOrThrow()).language;
    await post(app, "/api/signup", { personId: leaId, shiftId, email: "lea@example.test", remember: true, language: "it" });
    assert.equal(await language(leaId), "it");
    const mails = await deliver(admin, NOW);
    assert.deepEqual(mails.map((m) => m.subject).sort(), ["Conferma il dispositivo (Lea M.)", "Iscrizione confermata: Clubturnier, sabato 12 giugno 2027 (Lea M.)"]);
    assert.ok(mails.every((m) => m.html.includes('<html lang="it">')));

    const cookie = cookieOf(await post(app, "/api/link/redeem", { purpose: "verify_device", token: tokenIn(mails, "verify_device") }));
    const [reg] = (await get(app, "/api/my", cookie)).json().registrations;
    await post(app, "/api/my/cancel", { registrationId: reg.id, language: "<script>" }, cookie);
    assert.equal(await language(leaId), "de", "invalid input falls back to German");
    assert.deepEqual((await deliver(admin, NOW)).map((m) => m.subject), ["Abgemeldet: Clubturnier, Samstag, 12. Juni 2027"]);

    await post(app, "/api/guest", { firstName: "Gina", lastName: "Gast", email: "gina@example.test", shiftId, language: "fr" });
    const [link] = await deliver(admin, NOW);
    assert.equal(link?.subject, "Confirmer ton adresse");
    const done = (await post(app, "/api/link/redeem", { purpose: "guest_verify", token: tokenIn([link!], "guest_verify"), language: "en" })).json();
    assert.equal(await language(done.personId), "fr", "the guest form's language, set as tcw_member");
    assert.match((await deliver(admin, NOW))[0]!.subject, /^Inscription confirmée/);
  });
});

test("headers: strict CSP with Turnstile, no referrer, no caching of API answers", async () => {
  await withApp(async ({ app }) => {
    const res = await get(app, "/api/config");
    assert.deepEqual(res.json(), { turnstileSiteKey: null });
    assert.equal(res.headers["referrer-policy"], "no-referrer");
    assert.equal(res.headers["cache-control"], "no-store");
    assert.match(String(res.headers["content-security-policy"]), /frame-src https:\/\/challenges\.cloudflare\.com/);
    // The page's files do not count against the API limit (a cold load is about a dozen requests).
    for (let i = 0; i < 125; i++) assert.notEqual((await get(app, "/assets/x.js")).statusCode, 429);
    assert.notEqual((await get(app, "/api/config")).statusCode, 429);
  });
});

test("review: next season's sign-up in Meine Einsätze; inactive members stay in the team like on the Helferpunkte page; no guest sign-up for a collect-mode shift", async () => {
  await withApp(async ({ app, admin, shiftId, leaId }) => {
    await admin.insertInto("season").values({ year: 2028 }).execute();
    const { id: next } = await admin.insertInto("event").values({ season: 2028, name: "Opening 2028", points: 1, visible: true }).returning("id").executeTakeFirstOrThrow();
    const { id: nextDay } = await admin.insertInto("event_day").values({ event_id: next, day: "2028-04-08" }).returning("id").executeTakeFirstOrThrow();
    const { id: nextShift } = await admin.insertInto("shift").values({ day_id: nextDay, label: "Bar", starts: "10:00", ends: "14:00", min: 1, max: 2 }).returning("id").executeTakeFirstOrThrow();
    await post(app, "/api/signup", { personId: leaId, shiftId: nextShift, email: "lea@example.test", remember: true });
    const mails = await deliver(admin, NOW);
    const cookie = cookieOf(await post(app, "/api/link/redeem", { purpose: "verify_device", token: tokenIn(mails, "verify_device") }));
    assert.deepEqual((await get(app, "/api/my", cookie)).json().registrations.map((r: { event: string }) => r.event), ["Opening 2028"]);
    assert.ok((await post(app, "/api/link/inspect", { purpose: "manage", token: tokenIn(mails, "manage") })).json().registration);

    // After the season change a still valid link to a past event of the old season shows its registration.
    await post(app, "/api/signup", { personId: leaId, shiftId, email: "lea@example.test" });
    const oldLink = tokenIn(await deliver(admin, NOW), "manage");
    const setCurrent = async (year: number, day: string) => {
      await admin.updateTable("event_day").set({ day }).where("id", "=", (await admin.selectFrom("shift").select("day_id").where("id", "=", shiftId).executeTakeFirstOrThrow()).day_id).execute();
      await admin.updateTable("season").set({ is_current: false }).execute();
      await admin.updateTable("season").set({ is_current: true }).where("year", "=", year).execute();
    };
    await setCurrent(2028, "2027-05-25");
    const old = (await post(app, "/api/link/inspect", { purpose: "manage", token: oldLink })).json();
    assert.equal(old.registration?.event, "Clubturnier");
    await setCurrent(2027, "2027-06-12");

    // A teammate with a done event counts; going inactive changes nothing, as on the Helferpunkte page.
    const { id: ana } = await admin.insertInto("person").values({ name: "Ana Beispiel" }).returning("id").executeTakeFirstOrThrow();
    const team = await admin.selectFrom("team_assignment").select("team_id").where("person_id", "=", leaId).executeTakeFirstOrThrow();
    await admin.insertInto("team_assignment").values({ person_id: ana, team_id: team.team_id, season: 2027, is_primary: true }).execute();
    const day = await admin.selectFrom("shift").select("day_id").where("id", "=", shiftId).executeTakeFirstOrThrow();
    const ev = await admin.selectFrom("event_day").select("event_id").where("id", "=", day.day_id).executeTakeFirstOrThrow();
    await admin.insertInto("registration").values({ person_id: ana, event_id: ev.event_id, day_id: day.day_id, shift_id: shiftId, status: "completed", verified: true }).execute();
    assert.equal((await get(app, `/api/team/${leaId}`, cookie)).json().team.points, 1);
    await admin.updateTable("person").set({ active: false }).where("id", "=", ana).execute();
    const team2 = (await get(app, `/api/team/${leaId}`, cookie)).json().team;
    assert.deepEqual([team2.points, team2.involved, team2.players], [1, 1, 2]);

    const { id: cup } = await admin.insertInto("event").values({ season: 2027, name: "Waidcup", points: 2, visible: true, mode: "collect" }).returning("id").executeTakeFirstOrThrow();
    const { id: cupDay } = await admin.insertInto("event_day").values({ event_id: cup, day: "2027-07-03" }).returning("id").executeTakeFirstOrThrow();
    const { id: cupShift } = await admin.insertInto("shift").values({ day_id: cupDay, label: "Bar", starts: "10:00", ends: "14:00", min: 1, max: 2 }).returning("id").executeTakeFirstOrThrow();
    const guest = await post(app, "/api/guest", { firstName: "Gina", lastName: "Gast", email: "gina@example.test", shiftId: cupShift });
    assert.equal(guest.statusCode, 400);
  });
});

test("collect mode: several days at once, need and reserve, counts without names, availability in Meine Einsätze, guest for one day", async () => {
  await withApp(async ({ app, admin, leaId }) => {
    const { id: cup } = await admin.insertInto("event").values({ season: 2027, name: "Waidcup", points: 2, visible: true, mode: "collect" }).returning("id").executeTakeFirstOrThrow();
    const [d1, d2] = await Promise.all(["2027-07-03", "2027-07-04"].map(async (day, i) =>
      (await admin.insertInto("event_day").values({ event_id: cup, day, need: 1 + i }).returning("id").executeTakeFirstOrThrow()).id));
    const { id: morning } = await admin.insertInto("availability_window").values({ day_id: d2!, label: "Vormittag", starts: "09:00", ends: "13:00", sort: 1 }).returning("id").executeTakeFirstOrThrow();
    await admin.insertInto("availability_window").values({ day_id: d2!, label: "Abend", starts: "17:00", ends: "21:00", sort: 3 }).execute();
    const { id: ben } = await admin.insertInto("person").values({ name: "Ben Beispiel" }).returning("id").executeTakeFirstOrThrow();
    await admin.insertInto("person_email").values({ person_id: ben, email: "ben@example.test" }).execute();

    const lea = await post(app, "/api/signup", { personId: leaId, email: "lea@example.test", remember: true,
      days: [{ dayId: d1, wholeDay: true, windowIds: [] }, { dayId: d2, wholeDay: false, windowIds: [morning] }, { dayId: d2, wholeDay: true, windowIds: [] }] });
    assert.equal(lea.statusCode, 200, lea.body);
    const days = lea.json().days;
    assert.deepEqual(days.slice(0, 2), [{ dayId: d1, status: "registered" }, { dayId: d2, status: "registered" }]);
    assert.ok(days[2].error, "the same day twice: refused, the others stand");
    const benUp = (await post(app, "/api/signup", { personId: ben, email: "ben@example.test", days: [{ dayId: d1, wholeDay: true, windowIds: [] }] })).json();
    assert.deepEqual(benUp.days, [{ dayId: d1, status: "waitlisted" }], "over the need: reserve");

    const mails = await deliver(admin, NOW);
    assert.equal(mails.filter((m) => m.to === "lea@example.test" && m.subject.startsWith("Angemeldet")).length, 2, "one confirmation per day");
    const cookie = cookieOf(await post(app, "/api/link/redeem", { purpose: "verify_device", token: tokenIn(mails, "verify_device") }));
    const event = (await get(app, "/api/events", cookie)).json().events.find((e: { name: string }) => e.name === "Waidcup");
    assert.deepEqual(event.days.map((d: { collect: { need: number; taken: number; waitlist: number } }) => [d.collect.need, d.collect.taken, d.collect.waitlist]), [[1, 1, 1], [2, 1, 0]]);
    assert.deepEqual(event.days[1].collect.mine, [{ personId: leaId, status: "registered", wholeDay: false, windowIds: [morning] }]);
    assert.deepEqual(event.days[1].collect.windows.map((w: { label: string }) => w.label), ["Vormittag", "Abend"]);
    assert.ok(!JSON.stringify(event).includes("Ben"), "no names");
    const my = (await get(app, "/api/my", cookie)).json().registrations;
    assert.deepEqual(my.map((r: { availability: string; shift: unknown }) => [r.availability, r.shift]), [["Ganzer Tag", null], ["Vormittag", null]]);

    const guest = await post(app, "/api/guest", { firstName: "Gina", lastName: "Gast", email: "gina@example.test", day: { dayId: d2, wholeDay: true, windowIds: [] } });
    assert.equal(guest.statusCode, 200, guest.body);
    assert.equal((await post(app, "/api/guest", { firstName: "Gina", lastName: "Gast", email: "gina2@example.test", day: { dayId: d2, wholeDay: true, windowIds: [morning] } })).statusCode, 400, "both: refused");
  });
});

test("M5 standalone device access: existing sign-up reachable on new device without booking, families stay separate, removed address rejected", async () => {
  await withApp(async ({ app, admin, shiftId, leaId }) => {
    // Existing registration before the new device arrives; also a second family member on the same address (no team).
    const { id: tomId } = await admin.insertInto("person").values({ name: "Tom Muster", language: "fr" }).returning("id").executeTakeFirstOrThrow();
    await admin.insertInto("person_email").values({ person_id: tomId, email: "lea@example.test" }).execute();
    await admin.updateTable("person").set({ language: "en" }).where("id", "=", leaId).execute();
    const day = await admin.selectFrom("shift").select("day_id").where("id", "=", shiftId).executeTakeFirstOrThrow();
    const ev = await admin.selectFrom("event_day").select("event_id").where("id", "=", day.day_id).executeTakeFirstOrThrow();
    await admin.insertInto("registration").values({ person_id: leaId, event_id: ev.event_id, day_id: day.day_id, shift_id: shiftId, status: "registered", verified: true }).execute();
    await admin.insertInto("registration").values({ person_id: tomId, event_id: ev.event_id, day_id: day.day_id, shift_id: shiftId, status: "registered", verified: true }).execute();
    const regsBefore = await admin.selectFrom("registration").select(["id", "person_id", "status"]).orderBy("id").execute();

    // Unknown email: identical neutral response, no mail queued, no guest created.
    const unknown = await post(app, "/api/device/request", { email: "nobody@example.test", language: "it" });
    assert.equal(unknown.statusCode, 200);
    assert.deepEqual(unknown.json(), { ok: true });
    assert.equal((await deliver(admin, NOW)).length, 0);

    // Known family email: one labelled mail per active person; stored language untouched!
    const req = await post(app, "/api/device/request", { email: "LEA@example.test", language: "it" });
    assert.equal(req.statusCode, 200);
    assert.deepEqual(req.json(), { ok: true });
    assert.equal((await admin.selectFrom("person").select("language").where("id", "=", leaId).executeTakeFirstOrThrow()).language, "en");
    assert.equal((await admin.selectFrom("person").select("language").where("id", "=", tomId).executeTakeFirstOrThrow()).language, "fr");
    const mails = await deliver(admin, NOW);
    assert.equal(mails.length, 2, "one separate link per family member");
    assert.deepEqual(mails.map((m) => m.subject).sort(), ["Confirm your device (Lea M.)", "Confirmer ton appareil (Tom M.)"]);

    // Inspecting Lea's link changes nothing; redeeming adds only Lea (Tom stays hidden).
    const leaMail = mails.find((m) => m.subject.includes("Lea M."))!;
    const tomMail = mails.find((m) => m.subject.includes("Tom M."))!;
    const leaToken = tokenIn([leaMail], "verify_device");
    const tomToken = tokenIn([tomMail], "verify_device");
    assert.deepEqual((await post(app, "/api/link/inspect", { purpose: "verify_device", token: leaToken })).json(), {
      valid: true, label: "Lea M.", existingLabels: [], alreadyKnown: false,
    });
    const rLea = await post(app, "/api/link/redeem", { purpose: "verify_device", token: leaToken });
    assert.equal(rLea.json().ok, true);
    const cookie = cookieOf(rLea);

    // Only Lea's shift and team are visible; calendar works; registrations untouched!
    const myLea = (await get(app, "/api/my", cookie)).json();
    assert.deepEqual(myLea.persons.map((p: { label: string }) => p.label), ["Lea M."]);
    assert.deepEqual(myLea.registrations.map((r: { personId: number }) => r.personId), [leaId]);
    assert.equal(myLea.teams.length, 1);
    assert.equal((await get(app, `/api/my/calendar/${myLea.registrations[0].id}`, cookie)).statusCode, 200);
    assert.deepEqual(await admin.selectFrom("registration").select(["id", "person_id", "status"]).orderBy("id").execute(), regsBefore);

    // Parallel/duplicate redeem of Lea's single-use link fails.
    assert.equal((await post(app, "/api/link/redeem", { purpose: "verify_device", token: leaToken }, cookie)).json().ok, false);

    // Inspecting Tom's link on Lea's device shows Lea is already stored ("add profile").
    assert.deepEqual((await post(app, "/api/link/inspect", { purpose: "verify_device", token: tomToken }, cookie)).json(), {
      valid: true, label: "Tom M.", existingLabels: ["Lea M."], alreadyKnown: false,
    });
    // Redeeming Tom's link adds Tom to the same device; Tom has no team, yet calendar works for his shift too.
    const rTom = await post(app, "/api/link/redeem", { purpose: "verify_device", token: tomToken }, cookie);
    assert.equal(rTom.json().ok, true);
    const myBoth = (await get(app, "/api/my", cookie)).json();
    assert.deepEqual(myBoth.persons.map((p: { label: string }) => p.label), ["Lea M.", "Tom M."]);
    const tomReg = myBoth.registrations.find((r: { personId: number }) => r.personId === tomId);
    assert.equal((await get(app, `/api/my/calendar/${tomReg.id}`, cookie)).statusCode, 200);

    // Removed address invalidates a minted verify_device link before redemption.
    await post(app, "/api/device/request", { email: "lea@example.test" });
    const mails2 = await deliver(admin, NOW);
    const leaToken2 = tokenIn([mails2.find((m) => m.subject.includes("Lea M."))!], "verify_device");
    await admin.deleteFrom("person_email").where("person_id", "=", leaId).where("email", "=", "lea@example.test").execute();
    assert.equal((await post(app, "/api/link/inspect", { purpose: "verify_device", token: leaToken2 })).json().valid, false);
    assert.equal((await post(app, "/api/link/redeem", { purpose: "verify_device", token: leaToken2 })).json().ok, false);
  });
});
