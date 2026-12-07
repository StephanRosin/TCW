import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify, { type FastifyInstance, type FastifyRequest, type LightMyRequestResponse } from "fastify";
import { openPgTestDb } from "@tcw/core/test-db";
import { clientIp } from "./client-ip.js";
import { CLI_ACTOR, LIFETIMES, type AuthConfig, type AuthDb } from "./context.js";
import type { AuthSchema } from "./db-types.js";
import type { Mailer } from "./mailer.js";
import { consumeToken, issueToken } from "./one-time.js";
import type { Permissions } from "./permissions.js";
import { installAuth } from "./plugin.js";
import { createSession, purgeExpired } from "./sessions.js";
import { SoftAuthenticator } from "./test-authenticator.js";
import { createUser, replacePermissions, setDisabled } from "./users.js";

const ORIGIN = "https://tcwadmin.example.test";
const RP_ID = "tcwadmin.example.test";
const SESSION = "__Host-tcw_admin";
const CHALLENGE = "__Host-tcw_admin_wa";

class CapturingMailer implements Mailer {
  readonly sent: Array<{ to: string; link: string }> = [];
  constructor(private readonly behaviour: "ok" | "slow" | "fail" = "ok") {}
  async sendMagicLink(to: string, link: string): Promise<void> {
    if (this.behaviour === "slow") await new Promise((resolve) => setTimeout(resolve, 400));
    if (this.behaviour === "fail") throw new Error(`smtp down for ${link}`);
    this.sent.push({ to, link });
  }
  /** The mail goes out after the response; wait for it. */
  async waitFor(count: number): Promise<void> {
    for (let i = 0; i < 100 && this.sent.length < count; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(this.sent.length, count);
  }
}

interface Harness {
  db: AuthDb;
  app: FastifyInstance;
  clock: { t: Date };
  advance(ms: number): void;
  close(): Promise<void>;
}

async function setup(mailer: Mailer | null = null): Promise<Harness> {
  const { db, close } = await openPgTestDb<AuthSchema>(["auth"], "tcw_admin");
  const clock = { t: new Date("2027-03-01T10:00:00Z") };
  const config: AuthConfig = { origin: ORIGIN, rpId: RP_ID, rpName: "TCW Admin", trustedProxy: "", mailer, now: () => clock.t };
  const app = Fastify();
  installAuth(app, db, config);
  app.get("/api/ic", { config: { auth: { module: "ic_teams", level: "read" } } }, async () => ({ ok: true }));
  app.post("/api/ic", { config: { auth: { module: "ic_teams", level: "write" } } }, async () => ({ ok: true }));
  app.get("/api/waidcup", { config: { auth: { module: "waidcup", level: "read" } } }, async () => ({ ok: true }));
  app.get("/api/whoami", { config: { auth: "session" } }, async (request) => request.admin);
  app.get("/api/open", { config: { auth: "public" } }, async () => ({ ok: true }));
  app.get("/", async () => "shell");
  await app.ready();
  return {
    db, app, clock,
    advance: (ms) => { clock.t = new Date(clock.t.getTime() + ms); },
    async close() { await app.close(); await close(); },
  };
}

/** A user with these permissions and a session for them; returns the session cookie. */
async function userWithSession(h: Harness, email: string, permissions: Permissions): Promise<{ id: number; cookie: string }> {
  const { id } = await createUser(h.db, h.clock.t, CLI_ACTOR, { email, displayName: email.split("@")[0]!, permissions }, { force: true });
  // A registered passkey (only its row): makes the user count as a manager who can log in.
  await h.db.insertInto("admin_passkey").values({ credential_id: `test-${id}`, user_id: id, public_key: Buffer.alloc(1), created_at: h.clock.t }).execute();
  const token = await createSession(h.db, h.clock.t, id, { ip: null, userAgent: null });
  return { id, cookie: `${SESSION}=${token}` };
}

function call(h: Harness, method: "GET" | "POST" | "PUT" | "DELETE", url: string, options: { cookie?: string; body?: unknown; origin?: string | null } = {}) {
  const headers: Record<string, string> = {};
  if (options.cookie) headers.cookie = options.cookie;
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null && method !== "GET") headers.origin = origin;
  return h.app.inject({ method, url, headers, ...(options.body === undefined ? {} : { payload: options.body as object }) });
}

function cookieValue(response: LightMyRequestResponse, name: string): string {
  const header = response.headers["set-cookie"];
  const list = Array.isArray(header) ? header : header ? [String(header)] : [];
  const found = list.map((c) => c.split(";")[0]!).find((c) => c.startsWith(`${name}=`));
  assert.ok(found, `cookie ${name} not set`);
  return found;
}

test("Jede /api-Route braucht eine Auth-Angabe; Seiten ausserhalb /api sind offen", async () => {
  const h = await setup();
  try {
    const app = Fastify();
    installAuth(app, h.db, { origin: ORIGIN, rpId: RP_ID, rpName: "x", trustedProxy: "", mailer: null });
    assert.throws(() => app.get("/api/forgotten", async () => "x"), /keine Auth-Angabe/);
    await app.close();
    assert.equal((await call(h, "GET", "/")).body, "shell");
    assert.equal((await call(h, "GET", "/api/open")).statusCode, 200);
  } finally {
    await h.close();
  }
});

test("Rechte-Matrix: Modul und Stufe je Route, write schliesst read ein", async () => {
  const h = await setup();
  try {
    const users = {
      none: await userWithSession(h, "none@example.test", {}),
      icRead: await userWithSession(h, "icread@example.test", { ic_teams: "read" }),
      icWrite: await userWithSession(h, "icwrite@example.test", { ic_teams: "write" }),
      waidcup: await userWithSession(h, "waidcup@example.test", { waidcup: "write" }),
      manager: await userWithSession(h, "manager@example.test", { users: "write" }),
    };
    const routes: Array<["GET" | "POST", string]> = [["GET", "/api/ic"], ["POST", "/api/ic"], ["GET", "/api/waidcup"], ["GET", "/api/whoami"], ["GET", "/api/auth/users"], ["GET", "/api/open"]];
    const expected: Record<string, number[]> = {
      anonymous: [401, 401, 401, 401, 401, 200],
      none: [403, 403, 403, 200, 403, 200],
      icRead: [200, 403, 403, 200, 403, 200],
      icWrite: [200, 200, 403, 200, 403, 200],
      waidcup: [403, 403, 200, 200, 403, 200],
      manager: [403, 403, 403, 200, 200, 200],
    };
    for (const [who, statuses] of Object.entries(expected)) {
      const cookie = who === "anonymous" ? undefined : users[who as keyof typeof users].cookie;
      const got = await Promise.all(routes.map(([method, url]) => call(h, method, url, { cookie }).then((r) => r.statusCode)));
      assert.deepEqual(got, statuses, who);
    }
    // A disabled account stops at once, even if its sessions were not revoked.
    await h.db.updateTable("admin_user").set({ disabled_at: h.clock.t }).where("id", "=", users.icRead.id).execute();
    assert.equal((await call(h, "GET", "/api/ic", { cookie: users.icRead.cookie })).statusCode, 401);
  } finally {
    await h.close();
  }
});

test("Sitzung: ein Jahr gültig; Abmelden, Sperren und Rechteentzug wirken sofort", async () => {
  const h = await setup();
  try {
    const user = await userWithSession(h, "a@example.test", { ic_teams: "write", users: "write" });
    const other = await userWithSession(h, "b@example.test", { ic_teams: "write", users: "write" });
    assert.equal((await call(h, "GET", "/api/ic", { cookie: user.cookie })).statusCode, 200);
    assert.equal((await call(h, "GET", "/api/ic", { cookie: `${SESSION}=garbage` })).statusCode, 401);

    // One login lasts a year, also with long breaks; then it ends.
    h.advance(200 * 24 * 3_600_000);
    assert.equal((await call(h, "GET", "/api/ic", { cookie: user.cookie })).statusCode, 200, "after 200 days without a request");
    h.advance(164 * 24 * 3_600_000);
    assert.equal((await call(h, "GET", "/api/ic", { cookie: user.cookie })).statusCode, 200, "after 364 days");
    h.advance(2 * 24 * 3_600_000);
    assert.equal((await call(h, "GET", "/api/ic", { cookie: user.cookie })).statusCode, 401, "after 366 days");

    // Logout ends exactly this session.
    const s1 = `${SESSION}=${await createSession(h.db, h.clock.t, user.id, { ip: null, userAgent: null })}`;
    const s2 = `${SESSION}=${await createSession(h.db, h.clock.t, user.id, { ip: null, userAgent: null })}`;
    assert.equal((await call(h, "POST", "/api/auth/logout", { cookie: s1 })).statusCode, 200);
    assert.equal((await call(h, "GET", "/api/ic", { cookie: s1 })).statusCode, 401);
    assert.equal((await call(h, "GET", "/api/ic", { cookie: s2 })).statusCode, 200);

    // Another manager removes the permission, then disables the user: both on the next request.
    const managerCookie = `${SESSION}=${await createSession(h.db, h.clock.t, other.id, { ip: null, userAgent: null })}`;
    assert.equal((await call(h, "PUT", `/api/auth/users/${user.id}/permissions`, { cookie: managerCookie, body: { permissions: { ic_teams: "read" } } })).statusCode, 200);
    assert.equal((await call(h, "POST", "/api/ic", { cookie: s2 })).statusCode, 403);
    assert.equal((await call(h, "GET", "/api/ic", { cookie: s2 })).statusCode, 200);
    assert.equal((await call(h, "POST", `/api/auth/users/${user.id}/disable`, { cookie: managerCookie })).statusCode, 200);
    assert.equal((await call(h, "GET", "/api/ic", { cookie: s2 })).statusCode, 401);
  } finally {
    await h.close();
  }
});

test("CSRF: schreibende Anfragen nur vom eigenen Origin, auch die Anmeldung", async () => {
  const h = await setup();
  try {
    const { cookie } = await userWithSession(h, "a@example.test", { ic_teams: "write" });
    assert.equal((await call(h, "POST", "/api/ic", { cookie, origin: null })).statusCode, 403);
    assert.equal((await call(h, "POST", "/api/ic", { cookie, origin: "https://evil.example" })).statusCode, 403);
    assert.equal((await call(h, "POST", "/api/ic", { cookie })).statusCode, 200);
    assert.equal((await call(h, "POST", "/api/auth/login/options", { origin: "https://evil.example" })).statusCode, 403);
  } finally {
    await h.close();
  }
});

test("Einladung → Passkey → Anmeldung; Einladung, Challenge und fremde Antworten sind nicht wiederverwendbar", async () => {
  const h = await setup();
  try {
    const manager = await userWithSession(h, "manager@example.test", { users: "write" });
    const created = await call(h, "POST", "/api/auth/users", { cookie: manager.cookie, body: { email: "Neu@Example.test", displayName: "Neu", permissions: { ic_teams: "write" } } });
    assert.equal(created.statusCode, 201);
    const token = (created.json() as { inviteLink: string }).inviteLink.split("#invite=")[1]!;
    const device = new SoftAuthenticator(ORIGIN, RP_ID);

    // Without user verification the passkey is refused and the invite stays usable.
    const opts0 = await call(h, "POST", "/api/auth/invite/options", { body: { token } });
    const refused = await call(h, "POST", "/api/auth/invite/verify", {
      cookie: cookieValue(opts0, CHALLENGE), body: { token, response: device.register(opts0.json(), { userVerified: false }) },
    });
    assert.equal(refused.statusCode, 400);

    const opts = await call(h, "POST", "/api/auth/invite/options", { body: { token } });
    assert.equal(opts.statusCode, 200);
    const registered = await call(h, "POST", "/api/auth/invite/verify", { cookie: cookieValue(opts, CHALLENGE), body: { token, response: device.register(opts.json()) } });
    assert.equal(registered.statusCode, 200);
    const me = await call(h, "GET", "/api/whoami", { cookie: cookieValue(registered, SESSION) });
    assert.deepEqual([me.json().email, me.json().permissions], ["neu@example.test", { ic_teams: "write" }]);
    assert.equal((await call(h, "POST", "/api/auth/invite/options", { body: { token } })).statusCode, 400, "invite used up");

    // Log in with the passkey, no email needed.
    const login = await call(h, "POST", "/api/auth/login/options");
    const binding = cookieValue(login, CHALLENGE);
    const answer = device.login(login.json());
    const ok = await call(h, "POST", "/api/auth/login/verify", { cookie: binding, body: { response: answer } });
    assert.equal(ok.statusCode, 200);
    assert.equal((await call(h, "GET", "/api/whoami", { cookie: cookieValue(ok, SESSION) })).statusCode, 200);
    // A fresh, valid signature (counter moves on) against the used binding: only single use stops it.
    const replay = await call(h, "POST", "/api/auth/login/verify", { cookie: binding, body: { response: device.login(login.json()) } });
    assert.equal(replay.statusCode, 401, "challenge used up");
    assert.equal((await call(h, "POST", "/api/auth/login/verify", { cookie: binding, body: { response: { id: 1, response: null } } })).statusCode, 401, "malformed answer");

    for (const [label, response] of [
      ["without user verification", (o: never) => device.login(o, { userVerified: false })],
      ["from a foreign origin", (o: never) => device.login(o, { origin: "https://evil.example" })],
      ["from an unknown passkey", (o: never) => new SoftAuthenticator(ORIGIN, RP_ID).login(o)],
    ] as const) {
      const o = await call(h, "POST", "/api/auth/login/options");
      const r = await call(h, "POST", "/api/auth/login/verify", { cookie: cookieValue(o, CHALLENGE), body: { response: response(o.json() as never) } });
      assert.equal(r.statusCode, 401, label);
    }

    // A disabled user's passkey no longer logs in.
    const { id } = created.json() as { id: number };
    assert.equal((await call(h, "POST", `/api/auth/users/${id}/disable`, { cookie: manager.cookie })).statusCode, 200);
    const o = await call(h, "POST", "/api/auth/login/options");
    assert.equal((await call(h, "POST", "/api/auth/login/verify", { cookie: cookieValue(o, CHALLENGE), body: { response: device.login(o.json()) } })).statusCode, 401);
  } finally {
    await h.close();
  }
});

test("Einmal-Token: von zwei gleichzeitigen Einlösungen gewinnt genau eine", async () => {
  const h = await setup();
  try {
    const { id } = await userWithSession(h, "a@example.test", {});
    const token = await issueToken(h.db, h.clock.t, id, "magic_link", LIFETIMES.magicLinkMs);
    const results = await Promise.all([consumeToken(h.db, h.clock.t, token, "magic_link"), consumeToken(h.db, h.clock.t, token, "magic_link")]);
    assert.deepEqual(results.filter((r) => r !== null), [id]);
  } finally {
    await h.close();
  }
});

test("Magic Link: ohne Mailer zu, gleiche Antwort für unbekannte Adressen, einmalig, läuft ab, gebremst", async () => {
  const closed = await setup(null);
  try {
    assert.equal((await call(closed, "POST", "/api/auth/magic-link", { body: { email: "a@example.test" } })).statusCode, 503);
  } finally {
    await closed.close();
  }
  const mailer = new CapturingMailer();
  const h = await setup(mailer);
  try {
    await userWithSession(h, "a@example.test", { ic_teams: "read" });
    const unknown = await call(h, "POST", "/api/auth/magic-link", { body: { email: "nobody@example.test" } });
    const known = await call(h, "POST", "/api/auth/magic-link", { body: { email: "A@example.test" } });
    assert.deepEqual([unknown.statusCode, unknown.body], [known.statusCode, known.body]);
    await mailer.waitFor(1);
    assert.deepEqual(mailer.sent.map((m) => m.to), ["a@example.test"]);
    const token = mailer.sent[0]!.link.split("#magic=")[1]!;
    assert.ok(mailer.sent[0]!.link.startsWith(`${ORIGIN}/login#magic=`));

    const used = await call(h, "POST", "/api/auth/magic-link/consume", { body: { token } });
    assert.equal(used.statusCode, 200);
    assert.equal((await call(h, "GET", "/api/ic", { cookie: cookieValue(used, SESSION) })).statusCode, 200);
    assert.equal((await call(h, "POST", "/api/auth/magic-link/consume", { body: { token } })).statusCode, 400);

    await call(h, "POST", "/api/auth/magic-link", { body: { email: "a@example.test" } });
    await mailer.waitFor(2);
    h.advance(LIFETIMES.magicLinkMs + 1);
    assert.equal((await call(h, "POST", "/api/auth/magic-link/consume", { body: { token: mailer.sent[1]!.link.split("#magic=")[1]! } })).statusCode, 400);

    // 5 per address and 15 minutes (fresh window after the advance above).
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await call(h, "POST", "/api/auth/magic-link", { body: { email: "a@example.test" } })).statusCode);
    assert.deepEqual(statuses, [202, 202, 202, 202, 202, 429]);
    await mailer.waitFor(7);
  } finally {
    await h.close();
  }
  // A slow or broken mailer must not reveal that the address exists.
  for (const behaviour of ["slow", "fail"] as const) {
    const m = await setup(new CapturingMailer(behaviour));
    try {
      await userWithSession(m, "a@example.test", {});
      const started = Date.now();
      const r = await call(m, "POST", "/api/auth/magic-link", { body: { email: "a@example.test" } });
      assert.deepEqual([r.statusCode, r.body], [202, JSON.stringify({ ok: true })], behaviour);
      assert.ok(Date.now() - started < 300, `${behaviour}: answer does not wait for the mailer`);
      await new Promise((resolve) => setTimeout(resolve, 450));
    } finally {
      await m.close();
    }
  }
});

test("Letzter Verwalter: gleichzeitiges gegenseitiges Entmachten lässt genau einen übrig", async () => {
  const h = await setup();
  try {
    const a = await userWithSession(h, "a@example.test", { users: "write" });
    const b = await userWithSession(h, "b@example.test", { users: "write" });
    const actor = { userId: null, label: "test" };
    const managers = () => h.db.selectFrom("admin_permission").select("user_id").where("module", "=", "users").execute();
    // Warm both pool connections, so the two calls really overlap.
    await Promise.all([managers(), managers()]);
    const demote = await Promise.allSettled([
      replacePermissions(h.db, h.clock.t, actor, a.id, {}), replacePermissions(h.db, h.clock.t, actor, b.id, {}),
    ]);
    assert.deepEqual(demote.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
    assert.equal((await managers()).length, 1);

    const c = await userWithSession(h, "c@example.test", { users: "write" });
    const remaining = (await managers()).map((r) => r.user_id);
    const disable = await Promise.allSettled(remaining.map((id) => setDisabled(h.db, h.clock.t, actor, id, true)));
    assert.deepEqual(disable.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
    assert.ok(c.id > 0);
  } finally {
    await h.close();
  }
});

test("Benutzerverwaltung: der letzte Verwalter bleibt (ausser per CLI), Audit ohne Tokens", async () => {
  const h = await setup();
  try {
    const manager = await userWithSession(h, "manager@example.test", { users: "write" });
    assert.equal((await call(h, "PUT", `/api/auth/users/${manager.id}/permissions`, { cookie: manager.cookie, body: { permissions: {} } })).statusCode, 400);
    assert.equal((await call(h, "POST", `/api/auth/users/${manager.id}/disable`, { cookie: manager.cookie })).statusCode, 400);
    assert.equal((await call(h, "PUT", `/api/auth/users/${manager.id}/permissions`, { cookie: manager.cookie, body: { permissions: { nope: "write" } } })).statusCode, 400);

    // A second manager who has not redeemed the invite yet does not count.
    const pending = await call(h, "POST", "/api/auth/users", { cookie: manager.cookie, body: { email: "p@example.test", displayName: "P", permissions: { users: "write" } } });
    assert.equal(pending.statusCode, 201);
    assert.equal((await call(h, "PUT", `/api/auth/users/${manager.id}/permissions`, { cookie: manager.cookie, body: { permissions: {} } })).statusCode, 400);

    const created = await call(h, "POST", "/api/auth/users", { cookie: manager.cookie, body: { email: "b@example.test", displayName: "B", permissions: {} } });
    const { id, inviteLink } = created.json() as { id: number; inviteLink: string };
    // Lost device: a new invite removes the passkeys and ends the sessions of the account.
    await h.db.insertInto("admin_passkey").values({ credential_id: "b-old", user_id: id, public_key: Buffer.alloc(1), created_at: h.clock.t }).execute();
    const bSession = `${SESSION}=${await createSession(h.db, h.clock.t, id, { ip: null, userAgent: null })}`;
    const again = await call(h, "POST", `/api/auth/users/${id}/invite`, { cookie: manager.cookie });
    assert.equal((await h.db.selectFrom("admin_passkey").select("credential_id").where("user_id", "=", id).execute()).length, 0);
    assert.equal((await call(h, "GET", "/api/whoami", { cookie: bSession })).statusCode, 401);
    const tokens = [inviteLink, again.json().inviteLink as string].map((l) => l.split("#invite=")[1]!);
    assert.equal((await call(h, "POST", "/api/auth/invite/options", { body: { token: tokens[0] } })).statusCode, 400, "old invite replaced");
    assert.equal((await call(h, "POST", "/api/auth/invite/options", { body: { token: tokens[1] } })).statusCode, 200);
    // Disabling cancels the open invite for good, re-enabling does not revive it.
    assert.equal((await call(h, "POST", `/api/auth/users/${id}/disable`, { cookie: manager.cookie })).statusCode, 200);
    assert.equal((await call(h, "POST", `/api/auth/users/${id}/enable`, { cookie: manager.cookie })).statusCode, 200);
    assert.equal((await call(h, "POST", "/api/auth/invite/options", { body: { token: tokens[1] } })).statusCode, 400, "invite of a disabled user");

    await replacePermissions(h.db, h.clock.t, CLI_ACTOR, manager.id, {}, { force: true });
    const audit = (await call(h, "GET", "/api/auth/audit", { cookie: manager.cookie })).statusCode;
    assert.equal(audit, 403, "the CLI removed the manager's own rights");

    const rows = await h.db.selectFrom("audit").selectAll().orderBy("id").execute();
    assert.deepEqual(rows.map((r) => [r.actor, r.action]), [
      ["cli", "user.create"], ["cli", "user.invite"],
      [`user:${manager.id}`, "user.create"], [`user:${manager.id}`, "user.invite"],
      [`user:${manager.id}`, "user.create"], [`user:${manager.id}`, "user.invite"], [`user:${manager.id}`, "user.invite"],
      [`user:${manager.id}`, "user.disable"], [`user:${manager.id}`, "user.enable"],
      ["cli", "user.permissions"],
    ]);
    const text = JSON.stringify(rows);
    for (const token of tokens) assert.ok(!text.includes(token), "no token in the audit");
  } finally {
    await h.close();
  }
});

test("Bestätigung: Passkeys und Benutzerverwaltung nur mit frischer Anmeldung; neue Anmeldung ersetzt die alte Sitzung", async () => {
  const h = await setup();
  try {
    const manager = await userWithSession(h, "manager@example.test", { users: "write" });
    const created = await call(h, "POST", "/api/auth/users", { cookie: manager.cookie, body: { email: "b@example.test", displayName: "B", permissions: {} } });
    const token = (created.json() as { inviteLink: string }).inviteLink.split("#invite=")[1]!;
    const device = new SoftAuthenticator(ORIGIN, RP_ID);
    const opts = await call(h, "POST", "/api/auth/invite/options", { body: { token } });
    const first = cookieValue(await call(h, "POST", "/api/auth/invite/verify", { cookie: cookieValue(opts, CHALLENGE), body: { token, response: device.register(opts.json()) } }), SESSION);

    // Eleven minutes later the year-long session still reads, but no longer adds passkeys or manages users.
    h.advance(11 * 60_000);
    assert.equal((await call(h, "GET", "/api/auth/passkeys", { cookie: first })).statusCode, 200);
    const stale = await call(h, "POST", "/api/auth/passkeys/options", { cookie: first });
    assert.deepEqual([stale.statusCode, stale.json().reauth], [403, true]);
    const staleManager = await call(h, "POST", "/api/auth/users", { cookie: manager.cookie, body: { email: "c@example.test", displayName: "C", permissions: {} } });
    assert.deepEqual([staleManager.statusCode, staleManager.json().reauth], [403, true]);

    // Logging in again in the same browser: fresh, and the old session is gone.
    const login = await call(h, "POST", "/api/auth/login/options", { cookie: first });
    const ok = await call(h, "POST", "/api/auth/login/verify", { cookie: `${first}; ${cookieValue(login, CHALLENGE)}`, body: { response: device.login(login.json()) } });
    const second = cookieValue(ok, SESSION);
    assert.equal((await call(h, "GET", "/api/whoami", { cookie: first })).statusCode, 401, "previous session revoked");

    // Second device, then the list; the last passkey cannot be removed, a foreign one does not exist.
    const laptop = new SoftAuthenticator(ORIGIN, RP_ID);
    const add = await call(h, "POST", "/api/auth/passkeys/options", { cookie: second });
    assert.equal(add.statusCode, 200);
    const added = await call(h, "POST", "/api/auth/passkeys/verify", { cookie: `${second}; ${cookieValue(add, CHALLENGE)}`, body: { response: laptop.register(add.json()) } });
    assert.equal(added.statusCode, 200);
    const keys = (await call(h, "GET", "/api/auth/passkeys", { cookie: second })).json().items as Array<{ id: string }>;
    assert.equal(keys.length, 2);
    const remove = (id: string, options: { origin?: string } = {}) => call(h, "POST", "/api/auth/passkeys/remove", { cookie: second, body: { id }, ...options });
    assert.equal((await remove(`test-${manager.id}`)).statusCode, 400, "someone else's passkey");
    assert.equal((await remove(keys[0]!.id, { origin: "https://evil.example" })).statusCode, 403);
    // Removing a passkey ends the account's other sessions (one may be on that device), not this one.
    const elsewhere = `${SESSION}=${await createSession(h.db, h.clock.t, created.json().id, { ip: null, userAgent: null })}`;
    assert.equal((await remove(keys[0]!.id)).statusCode, 200);
    assert.equal((await call(h, "GET", "/api/whoami", { cookie: elsewhere })).statusCode, 401);
    assert.equal((await call(h, "GET", "/api/whoami", { cookie: second })).statusCode, 200);
    assert.equal((await remove(keys[1]!.id)).statusCode, 400, "the last one stays");
    assert.equal((await remove("x".repeat(300))).statusCode, 400, "long ids reach the handler");

    // A manager cannot lock or re-invite themselves through the API (only another manager or the CLI).
    const fresh = `${SESSION}=${await createSession(h.db, h.clock.t, manager.id, { ip: null, userAgent: null })}`;
    for (const action of ["disable", "invite"]) {
      assert.equal((await call(h, "POST", `/api/auth/users/${manager.id}/${action}`, { cookie: fresh })).statusCode, 400, action);
    }

    // End all own sessions: this browser and every other one.
    const other = `${SESSION}=${await createSession(h.db, h.clock.t, created.json().id, { ip: null, userAgent: null })}`;
    assert.equal((await call(h, "POST", "/api/auth/sessions/revoke", { cookie: second })).statusCode, 200);
    for (const c of [second, other]) assert.equal((await call(h, "GET", "/api/whoami", { cookie: c })).statusCode, 401);

    const actions = (await h.db.selectFrom("audit").select("action").orderBy("id").execute()).map((r) => r.action);
    // Refused removals roll back and leave no row.
    assert.deepEqual(actions.slice(-4), ["login.passkey", "passkey.add", "passkey.remove", "user.sessions.revoke"]);
  } finally {
    await h.close();
  }
});

test("Link für ein weiteres Gerät: frische Anmeldung, einmalig, 15 Minuten, bestehende Passkeys bleiben", async () => {
  const h = await setup();
  try {
    // Manager: removing a passkey checks that someone can still manage users.
    const me = await userWithSession(h, "me@example.test", { users: "write" });
    const linkOf = async (cookie: string) => {
      const response = await call(h, "POST", "/api/auth/passkeys/link", { cookie });
      assert.equal(response.statusCode, 200);
      return (response.json() as { link: string }).link.split("#invite=")[1]!;
    };
    let session = "";
    const redeem = async (token: string, device: SoftAuthenticator) => {
      const opts = await call(h, "POST", "/api/auth/invite/options", { body: { token } });
      if (opts.statusCode !== 200) return opts.statusCode;
      const done = await call(h, "POST", "/api/auth/invite/verify", { cookie: cookieValue(opts, CHALLENGE), body: { token, response: device.register(opts.json()) } });
      if (done.statusCode === 200) session = cookieValue(done, SESSION);
      return done.statusCode;
    };

    const phone = new SoftAuthenticator(ORIGIN, RP_ID);
    const replaced = await linkOf(me.cookie);
    const token = await linkOf(me.cookie);
    assert.equal(await redeem(replaced, phone), 400, "a new link replaces the open one");
    assert.equal(await redeem(token, phone), 200);
    assert.equal((await call(h, "GET", "/api/whoami", { cookie: session })).statusCode, 200, "the new device is logged in");
    assert.equal(await redeem(token, new SoftAuthenticator(ORIGIN, RP_ID)), 400, "single use");
    const keys = await h.db.selectFrom("admin_passkey").select("credential_id").where("user_id", "=", me.id).execute();
    assert.equal(keys.length, 2, "the existing passkey stays");

    // Cleaning up after a suspected theft also kills a link minted from the stolen session.
    const stolen = await linkOf(session);
    assert.equal((await call(h, "POST", "/api/auth/passkeys/remove", { cookie: me.cookie, body: { id: keys.find((k) => k.credential_id !== `test-${me.id}`)!.credential_id } })).statusCode, 200);
    assert.equal(await redeem(stolen, new SoftAuthenticator(ORIGIN, RP_ID)), 400, "removing a passkey cancels the link");
    const stolen2 = await linkOf(me.cookie);
    assert.equal((await call(h, "POST", "/api/auth/sessions/revoke", { cookie: me.cookie })).statusCode, 200);
    assert.equal(await redeem(stolen2, new SoftAuthenticator(ORIGIN, RP_ID)), 400, "ending all sessions cancels the link");
    const audit = (await h.db.selectFrom("audit").select("action").where("action", "=", "passkey.link").execute()).length;
    assert.equal(audit, 4);

    const again = await userWithSession(h, "me2@example.test", {});
    const late = await linkOf(again.cookie);
    h.advance(16 * 60_000);
    assert.equal(await redeem(late, new SoftAuthenticator(ORIGIN, RP_ID)), 400, "expired after 15 minutes");
    const stale = await call(h, "POST", "/api/auth/passkeys/link", { cookie: again.cookie });
    assert.deepEqual([stale.statusCode, stale.json().reauth], [403, true], "needs a fresh login");
    assert.equal((await call(h, "POST", "/api/auth/passkeys/link")).statusCode, 401);
  } finally {
    await h.close();
  }
});

test("Audit: fehlgeschlagene Anmeldung und Sperre wegen zu vieler Versuche, die Sperre einmal je Fenster", async () => {
  const h = await setup();
  try {
    const o = await call(h, "POST", "/api/auth/login/options");
    const unknown = new SoftAuthenticator(ORIGIN, RP_ID).login(o.json());
    assert.equal((await call(h, "POST", "/api/auth/login/verify", { cookie: cookieValue(o, CHALLENGE), body: { response: unknown } })).statusCode, 401);
    // More failures (a bare verify needs no challenge): only the first three per IP and window are audited.
    for (let i = 0; i < 4; i++) assert.equal((await call(h, "POST", "/api/auth/login/verify", { body: { response: unknown } })).statusCode, 401);
    const statuses: number[] = [];
    for (let i = 0; i < 27; i++) statuses.push((await call(h, "POST", "/api/auth/login/options")).statusCode);
    assert.deepEqual(statuses.filter((s) => s === 429).length, 3, "30 per IP and window: options + 5 verify + 24 pass");
    const rows = await h.db.selectFrom("audit").select(["action", "target", "detail"]).orderBy("id").execute();
    assert.deepEqual(rows.map((r) => [r.action, r.target ?? r.detail]), [
      ["login.failed", "passkey"], ["login.failed", "passkey"], ["login.failed", "passkey"], ["throttle.block", "ip:127.0.0.1"],
    ]);
    // The audit view keeps this noise apart from account changes.
    const manager = await userWithSession(h, "m@example.test", { users: "read" });
    const view = (await call(h, "GET", "/api/auth/audit", { cookie: manager.cookie })).json() as { items: Array<{ action: string }>; failures: Array<{ action: string }> };
    assert.deepEqual([view.items.map((r) => r.action), view.failures.length], [["user.invite", "user.create"], 4]);
  } finally {
    await h.close();
  }
});

test("Client-IP: X-Real-IP nur vom vertrauten Proxy, X-Forwarded-For nie", () => {
  const request = (peer: string, headers: Record<string, string>) => ({ socket: { remoteAddress: peer }, headers }) as unknown as FastifyRequest;
  const headers = { "x-real-ip": "203.0.113.9", "x-forwarded-for": "198.51.100.1" };
  assert.equal(clientIp(request("::ffff:10.0.0.2", headers), "10.0.0.2"), "203.0.113.9");
  assert.equal(clientIp(request("10.0.0.3", headers), "10.0.0.2"), "10.0.0.3");
  assert.equal(clientIp(request("10.0.0.2", headers), ""), "10.0.0.2");
});

test("purgeExpired löscht Abgelaufenes und lässt Gültiges stehen", async () => {
  const h = await setup();
  try {
    const { id, cookie } = await userWithSession(h, "a@example.test", { ic_teams: "read" });
    await issueToken(h.db, h.clock.t, id, "magic_link", LIFETIMES.magicLinkMs);
    h.advance(LIFETIMES.sessionMaxMs - 60_000);
    const live = `${SESSION}=${await createSession(h.db, h.clock.t, id, { ip: null, userAgent: null })}`;
    h.advance(120_000);
    assert.equal(await purgeExpired(h.db, h.clock.t), 3, "the old session, the magic link and the invite");
    assert.equal((await call(h, "GET", "/api/ic", { cookie: live })).statusCode, 200);
    assert.equal((await call(h, "GET", "/api/ic", { cookie })).statusCode, 401);
  } finally {
    await h.close();
  }
});
