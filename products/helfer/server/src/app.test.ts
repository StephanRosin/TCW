// Member app end to end, as its own login tcw_member (a missing grant fails here, not live). Synthetic data.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { openPgKysely, TCW_SEARCH_PATH, type TcwDb, type TcwSchema } from "@tcw/core";
import { openTestDb } from "@tcw/core/test-db";
import { deliver, tokenIn } from "@tcw/core/test-mail";
import { buildHelferApp } from "./app.js";

const ORIGIN = "http://helfer.local";
const NOW = new Date("2027-06-01T08:00:00Z");

interface Ctx { app: FastifyInstance; admin: TcwDb; shiftId: number; leaId: number }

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
    await run({ app, admin, shiftId, leaId });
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
  await withApp(async ({ app, admin, shiftId, leaId }) => {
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
    assert.deepEqual(my.points, [{ personId: leaId, points: 0 }]);
    const team = (await get(app, `/api/team/${leaId}`, cookie)).json().team;
    assert.equal(team.points, 0);
    assert.ok(team.target > 0 && team.players === 1 && team.involvedTarget === 1);
    assert.equal((await get(app, `/api/team/${leaId}`)).statusCode, 400, "no device: no team");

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
    assert.equal((await post(app, "/api/guest/send", { handle: start.handle })).statusCode, 200);
    const mails = await deliver(admin, NOW);
    const token = tokenIn(mails, "guest_verify");
    assert.deepEqual((await post(app, "/api/link/inspect", { purpose: "guest_verify", token })).json(), { valid: true, label: null });
    const done = await post(app, "/api/link/redeem", { purpose: "guest_verify", token });
    assert.equal(done.json().ok, true, done.body);
    assert.deepEqual(done.json().signup, { status: "registered" });
    assert.equal((await get(app, "/api/my", cookieOf(done))).json().persons[0].label, "Gina G.");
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

test("headers: strict CSP with Turnstile, no referrer, no caching of API answers", async () => {
  await withApp(async ({ app }) => {
    const res = await get(app, "/api/config");
    assert.deepEqual(res.json(), { turnstileSiteKey: null });
    assert.equal(res.headers["referrer-policy"], "no-referrer");
    assert.equal(res.headers["cache-control"], "no-store");
    assert.match(String(res.headers["content-security-policy"]), /frame-src https:\/\/challenges\.cloudflare\.com/);
  });
});
