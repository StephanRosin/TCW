/**
 * Admin auth for a Fastify app. `installAuth` goes on the root instance before any route:
 *
 * - Every /api route declares `config.auth`: "public", "session" or { module, level }. A route
 *   without it fails at registration (deny by default). Non-/api routes (the SPA shell) are public.
 * - Every non-GET request must come from the admin's own origin (CSRF).
 * - The user, the session and the permissions are read from the database per request.
 *
 * Tokens travel in POST bodies only (request URLs are logged); links carry them in the fragment.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { audit } from "./audit.js";
import { clientIp } from "./client-ip.js";
import { LIFETIMES, type Actor, type AuthConfig, type AuthDb } from "./context.js";
import { consumeToken, issueToken, peekToken } from "./one-time.js";
import { authenticationOptions, registrationOptions, storePasskey, verifyAuthentication, verifyRegistration } from "./passkeys.js";
import { allows, parsePermissions, type Level, type Module } from "./permissions.js";
import { createSession, resolveSession, revokeSession, type AdminIdentity } from "./sessions.js";
import { countHit } from "./throttle.js";
import { hashToken } from "./tokens.js";
import {
  AuthInputError, createUser, deviceLink, endSessions, findUserByEmail, listPasskeys, listUsers, reinvite, removePasskey, replacePermissions, setDisabled,
} from "./users.js";

export type RouteAuth = "public" | "session" | { module: Module; level: Level };

declare module "fastify" {
  interface FastifyContextConfig {
    auth?: RouteAuth;
    /** Needs a login of at most LIFETIMES.freshLoginMs: a stolen long-lived cookie alone is not enough. */
    fresh?: boolean;
  }
  interface FastifyRequest {
    admin: AdminIdentity | null;
  }
}

const WINDOW_MS = 15 * 60_000;
/** Per 15 minutes. */
const LIMITS = { perIp: 30, magicPerEmail: 5 } as const;
/** Failed logins audited per IP and window; more would let one address push real events out of view. */
const AUDITED_FAILURES = 3;
/** Shown separately in the audit view, so noise from the internet cannot hide account changes. */
const NOISE = ["login.failed", "throttle.block"];

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const REAUTH = { error: "Bitte zur Bestätigung neu anmelden.", reauth: true } as const;

export function installAuth(app: FastifyInstance, db: AuthDb, config: AuthConfig): void {
  const now = config.now ?? (() => new Date());
  const secure = config.origin.startsWith("https://");
  // __Host- cookies need Secure; plain http (local development) uses names without the prefix.
  const sessionCookie = secure ? "__Host-tcw_admin" : "tcw_admin";
  const challengeCookie = secure ? "__Host-tcw_admin_wa" : "tcw_admin_wa";

  app.decorateRequest("admin", null);

  app.addHook("onRoute", (route) => {
    const url = route.url ?? route.path;
    if ((url === "/api" || url.startsWith("/api/")) && route.config?.auth === undefined) {
      throw new Error(`Route ${String(route.method)} ${url} hat keine Auth-Angabe (config.auth).`);
    }
  });

  app.addHook("onRequest", async (request, reply) => {
    const rule = request.routeOptions.config?.auth;
    if (rule === undefined) return; // non-/api route
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && request.headers.origin !== config.origin) {
      return reply.code(403).send({ error: "Anfrage von fremder Herkunft abgelehnt." });
    }
    if (rule === "public") return;
    const token = readCookie(request, sessionCookie);
    request.admin = token ? await resolveSession(db, now(), token) : null;
    if (!request.admin) return reply.code(401).send({ error: "Bitte anmelden." });
    if (rule !== "session" && !allows(request.admin.permissions, rule.module, rule.level)) {
      return reply.code(403).send({ error: "Keine Berechtigung für diesen Bereich." });
    }
    if (request.routeOptions.config?.fresh && now().getTime() - request.admin.loggedInAt.getTime() > LIFETIMES.freshLoginMs) {
      return reply.code(403).send(REAUTH);
    }
  });


  const ip = (request: FastifyRequest): string => clientIp(request, config.trustedProxy);
  const actorOf = (request: FastifyRequest): Actor =>
    request.admin ? { userId: request.admin.userId, label: `user:${request.admin.userId}`, ip: ip(request) } : { userId: null, label: "anonymous", ip: ip(request) };

  async function throttle(request: FastifyRequest, ...keys: Array<[string, number]>): Promise<void> {
    const all: Array<[string, number]> = [[`ip:${ip(request)}`, LIMITS.perIp], ...keys];
    const hits = await Promise.all(all.map(([key]) => countHit(db, now(), key, WINDOW_MS)));
    if (all.every(([, limit], i) => hits[i]! <= limit)) return;
    // One audit row per key and window (the first refused request), not one per refused request.
    const justBlocked = all.filter(([, limit], i) => hits[i] === limit + 1).map(([key]) => key);
    if (justBlocked.length > 0) await audit(db, now(), actorOf(request), "throttle.block", justBlocked.join(" "));
    throw new HttpError(429, "Zu viele Versuche. Bitte später nochmals.");
  }

  async function loginFailed(request: FastifyRequest, how: string): Promise<void> {
    if ((await countHit(db, now(), `fail:${ip(request)}`, WINDOW_MS)) <= AUDITED_FAILURES) {
      await audit(db, now(), actorOf(request), "login.failed", undefined, how);
    }
  }

  async function startSession(request: FastifyRequest, reply: FastifyReply, userId: number, how: string): Promise<void> {
    const at = now();
    // A new login replaces the session this browser had, so it does not linger for a year.
    const previous = readCookie(request, sessionCookie);
    if (previous) await revokeSession(db, at, previous);
    const token = await createSession(db, at, userId, { ip: ip(request), userAgent: request.headers["user-agent"] ?? null });
    await audit(db, at, { userId, label: `user:${userId}`, ip: ip(request) }, `login.${how}`);
    setCookies(reply, [
      cookie(sessionCookie, token, LIFETIMES.sessionMaxMs / 1000, secure),
      cookie(challengeCookie, "", 0, secure),
    ]);
  }

  // ----- Passkey login (no email: discoverable credentials) -----
  app.post("/api/auth/login/options", { config: { auth: "public" } }, handled(async (request, reply) => {
    await throttle(request);
    const { options, binding } = await authenticationOptions(db, config, now());
    setCookies(reply, [cookie(challengeCookie, binding, LIFETIMES.challengeMs / 1000, secure)]);
    return options;
  }));

  app.post("/api/auth/login/verify", { config: { auth: "public" } }, handled(async (request, reply) => {
    await throttle(request);
    const response = objectField<AuthenticationResponseJSON>(request.body, "response");
    const binding = readCookie(request, challengeCookie);
    const userId = binding ? await verifyAuthentication(db, config, now(), binding, response) : null;
    if (userId === null) {
      await loginFailed(request, "passkey");
      throw new HttpError(401, "Anmeldung mit Passkey fehlgeschlagen.");
    }
    await startSession(request, reply, userId, "passkey");
    return { ok: true };
  }));

  // ----- Invite or device link: register a passkey on this device -----
  app.post("/api/auth/invite/options", { config: { auth: "public" } }, handled(async (request, reply) => {
    await throttle(request);
    const token = stringField(request.body, "token");
    const userId = await peekToken(db, now(), token, "invite");
    if (userId === null) throw new HttpError(400, "Dieser Link ist ungültig oder abgelaufen.");
    const { options, binding } = await registrationOptions(db, config, now(), userId, hashToken(token));
    setCookies(reply, [cookie(challengeCookie, binding, LIFETIMES.challengeMs / 1000, secure)]);
    return options;
  }));

  app.post("/api/auth/invite/verify", { config: { auth: "public" } }, handled(async (request, reply) => {
    await throttle(request);
    const token = stringField(request.body, "token");
    const response = objectField<RegistrationResponseJSON>(request.body, "response");
    const binding = readCookie(request, challengeCookie);
    const pending = binding ? await verifyRegistration(db, config, now(), binding, response) : null;
    if (pending?.tokenHash?.compare(hashToken(token)) !== 0) {
      throw new HttpError(400, "Passkey konnte nicht gespeichert werden. Bitte nochmals versuchen.");
    }
    // The invite is used up together with storing the passkey, never before.
    const stored = await db.transaction().execute(async (trx) => {
      const at = now();
      if ((await consumeToken(trx, at, token, "invite")) !== pending.userId) return false;
      await storePasskey(trx, at, pending);
      await audit(trx, at, { userId: pending.userId, label: `user:${pending.userId}`, ip: ip(request) }, "passkey.add", undefined, "invite");
      return true;
    });
    if (!stored) throw new HttpError(400, "Dieser Link ist ungültig oder abgelaufen.");
    await startSession(request, reply, pending.userId, "invite");
    return { ok: true };
  }));

  // ----- Own passkeys: list, add (e.g. a second device), remove -----
  const ownFresh = { auth: "session", fresh: true } as const;
  app.post("/api/auth/passkeys/link", { config: ownFresh }, handled(async (request) => {
    await throttle(request);
    return { link: `${config.origin}/login#invite=${await deviceLink(db, now(), actorOf(request), request.admin!.userId)}` };
  }));
  app.get("/api/auth/passkeys", { config: { auth: "session" } }, handled(async (request) => ({ items: await listPasskeys(db, request.admin!.userId) })));

  // The id goes in the body: credential ids can be longer than a path parameter may be.
  app.post("/api/auth/passkeys/remove", { config: ownFresh }, handled(async (request) => {
    const keep = readCookie(request, sessionCookie) ?? "";
    await removePasskey(db, now(), actorOf(request), request.admin!.userId, stringField(request.body, "id"), keep);
    return { ok: true };
  }));

  app.post("/api/auth/passkeys/options", { config: ownFresh }, handled(async (request, reply) => {
    await throttle(request);
    const { options, binding } = await registrationOptions(db, config, now(), request.admin!.userId, null);
    setCookies(reply, [cookie(challengeCookie, binding, LIFETIMES.challengeMs / 1000, secure)]);
    return options;
  }));

  app.post("/api/auth/passkeys/verify", { config: ownFresh }, handled(async (request, reply) => {
    await throttle(request);
    const response = objectField<RegistrationResponseJSON>(request.body, "response");
    const binding = readCookie(request, challengeCookie);
    const pending = binding ? await verifyRegistration(db, config, now(), binding, response) : null;
    if (pending?.tokenHash !== null || pending.userId !== request.admin!.userId) {
      throw new HttpError(400, "Passkey konnte nicht gespeichert werden. Bitte nochmals versuchen.");
    }
    await db.transaction().execute(async (trx) => {
      await storePasskey(trx, now(), pending);
      await audit(trx, now(), actorOf(request), "passkey.add");
    });
    setCookies(reply, [cookie(challengeCookie, "", 0, secure)]);
    return { ok: true };
  }));

  // ----- Magic link -----
  app.post("/api/auth/magic-link", { config: { auth: "public" } }, handled(async (request, reply) => {
    if (!config.mailer) throw new HttpError(503, "Anmeldung per E-Mail ist noch nicht eingerichtet.");
    const email = stringField(request.body, "email").trim().toLowerCase();
    await throttle(request, [`magic:${email}`, LIMITS.magicPerEmail]);
    const user = /^[^@\s]+@[^@\s]+$/.test(email) ? await findUserByEmail(db, email) : null;
    if (user && !user.disabled) {
      // Not awaited: neither the mailer's speed nor its failure may tell whether the address has an account.
      const mailer = config.mailer;
      const actor = actorOf(request);
      void (async () => {
        const token = await issueToken(db, now(), user.id, "magic_link", LIFETIMES.magicLinkMs);
        await mailer.sendMagicLink(email, `${config.origin}/login#magic=${token}`);
        await audit(db, now(), actor, "magic_link.send", email);
      })().catch((error: unknown) => request.log.error({ err: error }, "Magic-Link-Mail konnte nicht verschickt werden."));
    }
    // Same answer whether or not the address has an account.
    return reply.code(202).send({ ok: true });
  }));

  app.post("/api/auth/magic-link/consume", { config: { auth: "public" } }, handled(async (request, reply) => {
    await throttle(request);
    const userId = await consumeToken(db, now(), stringField(request.body, "token"), "magic_link");
    if (userId === null) {
      await loginFailed(request, "magic_link");
      throw new HttpError(400, "Dieser Anmeldelink ist ungültig oder abgelaufen.");
    }
    await startSession(request, reply, userId, "magic_link");
    return { ok: true };
  }));

  // ----- Session -----
  app.get("/api/auth/me", { config: { auth: "session" } }, handled(async (request) => request.admin));

  app.post("/api/auth/logout", { config: { auth: "session" } }, handled(async (request, reply) => {
    const token = readCookie(request, sessionCookie);
    if (token) await revokeSession(db, now(), token);
    await audit(db, now(), actorOf(request), "logout");
    setCookies(reply, [cookie(sessionCookie, "", 0, secure)]);
    return { ok: true };
  }));

  // Ends every session of the caller, on all devices, this one included.
  app.post("/api/auth/sessions/revoke", { config: { auth: "session" } }, handled(async (request, reply) => {
    await endSessions(db, now(), actorOf(request), request.admin!.userId);
    setCookies(reply, [cookie(sessionCookie, "", 0, secure)]);
    return { ok: true };
  }));

  // ----- User management (module "users") -----
  const read = { auth: { module: "users", level: "read" } } as const;
  const write = { auth: { module: "users", level: "write" }, fresh: true } as const;
  const inviteLink = (token: string): string => `${config.origin}/login#invite=${token}`;

  app.get("/api/auth/users", { config: read }, handled(async () => ({ items: await listUsers(db) })));

  app.post("/api/auth/users", { config: write }, handled(async (request, reply) => {
    const body = request.body as Record<string, unknown> | null;
    const permissions = parsePermissions(body?.permissions ?? {});
    if (!permissions) throw new AuthInputError("Ungültige Berechtigungen.");
    const { id, inviteToken } = await createUser(db, now(), actorOf(request), {
      email: stringField(body, "email"), displayName: stringField(body, "displayName"), permissions,
    });
    // The admin hands the link over; it is shown once and never stored in clear.
    return reply.code(201).send({ id, inviteLink: inviteLink(inviteToken) });
  }));

  app.put("/api/auth/users/:id/permissions", { config: write }, handled(async (request) => {
    const permissions = parsePermissions((request.body as Record<string, unknown> | null)?.permissions);
    if (!permissions) throw new AuthInputError("Ungültige Berechtigungen.");
    await replacePermissions(db, now(), actorOf(request), userIdParam(request), permissions);
    return { ok: true };
  }));

  app.post("/api/auth/users/:id/disable", { config: write }, handled(async (request) => {
    await setDisabled(db, now(), actorOf(request), otherUserParam(request), true);
    return { ok: true };
  }));

  app.post("/api/auth/users/:id/enable", { config: write }, handled(async (request) => {
    await setDisabled(db, now(), actorOf(request), userIdParam(request), false);
    return { ok: true };
  }));

  app.post("/api/auth/users/:id/invite", { config: write }, handled(async (request) => ({
    inviteLink: inviteLink(await reinvite(db, now(), actorOf(request), otherUserParam(request))),
  })));

  app.post("/api/auth/users/:id/sessions/revoke", { config: write }, handled(async (request) => {
    await endSessions(db, now(), actorOf(request), userIdParam(request));
    return { ok: true };
  }));

  const auditRows = () => db.selectFrom("audit").select(["id", "at", "actor", "action", "target", "ip", "detail"]).orderBy("id", "desc");
  app.get("/api/auth/audit", { config: read }, handled(async () => {
    const [items, failures] = await Promise.all([
      auditRows().where("action", "not in", NOISE).limit(500).execute(),
      auditRows().where("action", "in", NOISE).limit(100).execute(),
    ]);
    return { items, failures };
  }));
}

type Handler = (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

/** Turns the auth errors into their status with { error }; anything else goes to the app's error handler. */
function handled(fn: Handler): Handler {
  return async (request, reply) => {
    try {
      return await fn(request, reply);
    } catch (error) {
      if (error instanceof HttpError) return reply.code(error.status).send({ error: error.message });
      if (error instanceof AuthInputError) return reply.code(400).send({ error: error.message });
      // Unique violation, e.g. a passkey registered twice: never pass the database message on.
      if ((error as { code?: string }).code === "23505") return reply.code(409).send({ error: "Das gibt es schon." });
      throw error;
    }
  };
}

function stringField(body: unknown, name: string): string {
  const value = (body as Record<string, unknown> | null)?.[name];
  if (typeof value !== "string" || value.length === 0 || value.length > 500) throw new AuthInputError(`Feld '${name}' fehlt.`);
  return value;
}

function objectField<T>(body: unknown, name: string): T {
  const value = (body as Record<string, unknown> | null)?.[name];
  if (typeof value !== "object" || value === null) throw new AuthInputError(`Feld '${name}' fehlt.`);
  return value as T;
}

/** admin_user.id ist int4; groessere Werte waeren in PostgreSQL ein Serverfehler statt 400. */
const MAX_USER_ID = 2_147_483_647;

function userIdParam(request: FastifyRequest): number {
  const id = Number((request.params as { id?: string }).id);
  if (!Number.isInteger(id) || id <= 0 || id > MAX_USER_ID) throw new AuthInputError("Ungültige Konto-ID.");
  return id;
}

/** Locking or re-inviting oneself would end one's own access mid-click; that goes through another manager or the CLI. */
function otherUserParam(request: FastifyRequest): number {
  const id = userIdParam(request);
  if (id === request.admin?.userId) throw new AuthInputError("Das eigene Konto kann hier nicht gesperrt oder neu eingeladen werden.");
  return id;
}

function readCookie(request: FastifyRequest, name: string): string | undefined {
  for (const part of (request.headers.cookie ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=") || undefined;
  }
  return undefined;
}

function cookie(name: string, value: string, maxAgeSeconds: number, secure: boolean): string {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(maxAgeSeconds)}${secure ? "; Secure" : ""}`;
}

function setCookies(reply: FastifyReply, cookies: string[]): void {
  const existing = reply.getHeader("set-cookie");
  const list = Array.isArray(existing) ? existing.map(String) : [];
  if (existing !== undefined && !Array.isArray(existing)) list.push(String(existing));
  reply.header("set-cookie", [...list, ...cookies]);
}
