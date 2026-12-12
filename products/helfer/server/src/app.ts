/**
 * Helfer member app (helfer.sterostxc.ch, Phase C5): events, sign-up, link pages, "Meine Einsätze",
 * "Mein Team". No login: a verified device (cookie) or a link from a mail identifies the person
 * (docs/platform/c3-identity.md, c5-member-app.md). Runs as tcw_member, which may only read the plan
 * and write a member's own actions. Mails are only queued here; the admin process sends them.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import fastifyStatic from "@fastify/static";
import rateLimit from "@fastify/rate-limit";
import {
  cancelAsMember, confirmAddEmail, ConflictError, currentSeason, databaseHealth, devicePersons, DEVICE_MS, forgetDevice, inspectPendingToken, inspectToken,
  listMemberEvents, lookupByEmail, mailLanguage, memberRegistrations, memberTeam, memberTeams, notMe, openTcwDb, recover, requestAddEmail,
  requestDeviceAccess, requestDeviceVerification, requestRecovery, sendGuestLink, SERVER_LOGGER_OPTIONS, signUpMember, signUpMemberDays, startGuest, ValidationError, verifyDevice,
  verifyGuest, type TcwDb,
} from "@tcw/core";
import { clientIp, publicRateLimit } from "@tcw/auth";
import { helferCalendarEntry, icsCalendar } from "@tcw/shared";
import { HELFER_SECURITY_HEADERS, verifyTurnstile } from "./security.js";

export interface HelferConfig {
  databaseUrl: string;
  /** Own origin: CSRF check, cookie prefix (https → __Host-). */
  origin: string;
  trustedProxy: string;
  /** Unset = Turnstile off (development, or until the Cloudflare keys exist). */
  turnstileSecret: string;
  turnstileSiteKey: string;
  webDist: string;
  /** Tests: a fixed clock. */
  now?: () => Date;
}

export function readHelferConfig(env: NodeJS.ProcessEnv = process.env): HelferConfig {
  const databaseUrl = env.DATABASE_URL?.trim() ?? "";
  if (!databaseUrl) throw new Error("DATABASE_URL fehlt (Login tcw_member).");
  return {
    databaseUrl,
    origin: new URL(env.HELFER_ORIGIN?.trim() || "http://localhost:5175").origin,
    trustedProxy: env.TRUSTED_PROXY?.trim() ?? "",
    turnstileSecret: env.TURNSTILE_SECRET?.trim() ?? "",
    turnstileSiteKey: env.TURNSTILE_SITE_KEY?.trim() ?? "",
    webDist: resolve(import.meta.dirname, "../../web/dist"),
  };
}

const TOO_MANY = "Zu viele Versuche";
const PURPOSES = ["verify_device", "not_me", "guest_verify", "recovery", "add_email"] as const;
type Purpose = (typeof PURPOSES)[number];

/** Body fields: strings and ids are checked here, the services check the rest. */
function str(body: unknown, key: string, max = 200): string {
  const value = (body as Record<string, unknown> | null)?.[key];
  if (typeof value !== "string" || value.length > max) throw new ValidationError("Ungültige Anfrage.");
  return value;
}
function optStr(body: unknown, key: string, max = 500): string | undefined {
  const value = (body as Record<string, unknown> | null)?.[key];
  return value === undefined || value === null || value === "" ? undefined : str(body, key, max);
}
/** Collect mode: one day's report ("Ganzer Tag" or windows); the service checks they belong to the day. */
function dayReport(value: unknown): { dayId: number; wholeDay: boolean; windowIds: number[] } {
  const v = value as { dayId?: unknown; wholeDay?: unknown; windowIds?: unknown } | null;
  const windowIds = Array.isArray(v?.windowIds) ? v.windowIds : null;
  if (!v || typeof v.wholeDay !== "boolean" || !windowIds || windowIds.length > 20
    || !windowIds.every((w) => typeof w === "number" && Number.isInteger(w) && w > 0 && w <= 2_147_483_647)) throw new ValidationError("Ungültige Anfrage.");
  return { dayId: id(v, "dayId"), wholeDay: v.wholeDay, windowIds: windowIds as number[] };
}
/** The app language the client sends with every POST: mails follow it; anything else is German. */
const language = (body: unknown) => mailLanguage((body as Record<string, unknown> | null)?.language);
function id(body: unknown, key: string): number {
  const value = (body as Record<string, unknown> | null)?.[key];
  // ids are int4: larger values would reach PostgreSQL as an error (500).
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0 || value > 2_147_483_647) throw new ValidationError("Ungültige Anfrage.");
  return value;
}

export async function buildHelferApp(config: HelferConfig, database: TcwDb = openTcwDb(config.databaseUrl)): Promise<FastifyInstance> {
  const app = Fastify({ logger: { ...SERVER_LOGGER_OPTIONS }, bodyLimit: 16 * 1024 });
  if (config.origin.startsWith("https://") && !config.turnstileSecret) app.log.warn("Turnstile ist aus (TURNSTILE_SECRET fehlt).");
  const now = config.now ?? (() => new Date());
  const secure = config.origin.startsWith("https://");
  // __Host- needs Secure; plain http (local development) uses the name without the prefix.
  const deviceCookie = secure ? "__Host-helfer_device" : "helfer_device";
  const ipOf = (request: FastifyRequest): string => clientIp(request, config.trustedProxy);

  await app.register(rateLimit, publicRateLimit(config.trustedProxy));

  const readDevice = (request: FastifyRequest): string | null => {
    for (const part of (request.headers.cookie ?? "").split(";")) {
      const [key, ...rest] = part.trim().split("=");
      if (key === deviceCookie) return rest.join("=") || null;
    }
    return null;
  };
  const setDevice = (reply: FastifyReply, value: string, maxAgeMs: number): void => {
    reply.header("set-cookie", `${deviceCookie}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(maxAgeMs / 1000)}${secure ? "; Secure" : ""}`);
  };
  const turnstile = async (request: FastifyRequest): Promise<void> => {
    if (!config.turnstileSecret) return;
    const ok = await verifyTurnstile(config.turnstileSecret, optStr(request.body, "turnstile", 4096) ?? "", ipOf(request), request.log);
    if (!ok) throw new ValidationError("Bitte die Sicherheitsprüfung wiederholen.");
  };
  /** The persons this device knows; a requested person must be one of them. */
  const knownPerson = async (request: FastifyRequest, personId: number): Promise<void> => {
    const persons = await devicePersons(database, readDevice(request), now());
    if (!persons.some((p) => p.id === personId)) throw new ValidationError("Dieses Gerät kennt diese Person nicht.");
  };

  app.addHook("onRequest", (request, reply, done) => {
    // CSRF: every state change comes from our own pages.
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && request.headers.origin !== config.origin) {
      void reply.code(403).send({ error: "Ungültige Anfrage." });
      return;
    }
    done();
  });
  app.addHook("onSend", (request, reply, payload, done) => {
    for (const [header, value] of Object.entries(HELFER_SECURITY_HEADERS)) reply.header(header, value);
    // The matched route, not the raw URL: "/%61pi/…" reaches an /api/ route but does not start with it.
    if ((request.routeOptions.url ?? "").startsWith("/api/")) reply.header("Cache-Control", "no-store");
    done(null, payload);
  });
  app.addHook("onClose", async () => {
    await database.destroy();
  });
  app.setErrorHandler((error: Error & { statusCode?: number }, request, reply) => {
    if (error instanceof ValidationError) return reply.code(error.message.startsWith(TOO_MANY) ? 429 : 400).send({ error: error.message });
    if (error instanceof ConflictError) return reply.code(409).send({ error: error.message });
    const status = error.statusCode ?? 500;
    if (status >= 400 && status < 500) return reply.code(status).send({ error: status === 429 ? "Zu viele Anfragen." : "Ungültige Anfrage." });
    request.log.error(error);
    return reply.code(500).send({ error: "Interner Serverfehler" });
  });

  app.get("/api/health", async (request, reply) => {
    const { database: backend, error } = await databaseHealth(database);
    if (error !== undefined) {
      request.log.error(`Datenbank antwortet nicht: ${error}`);
      void reply.code(503);
    }
    return { ok: error === undefined, service: "helfer", time: now().toISOString(), database: backend };
  });

  app.get("/api/config", () => ({ turnstileSiteKey: config.turnstileSiteKey || null }));

  /** The device's persons (empty when unknown) and the events with counts; own entries marked. */
  app.get("/api/events", async (request) => {
    const persons = await devicePersons(database, readDevice(request), now());
    const events = await listMemberEvents(database, { personIds: persons.map((p) => p.id), now: now() });
    return { persons, events };
  });

  app.post("/api/lookup", async (request) => {
    await turnstile(request);
    return { persons: await lookupByEmail(database, { email: str(request.body, "email"), ip: ipOf(request), now: now() }) };
  });

  /** Standalone device verification from "Meine Einsätze": never creates a sign-up or guest and never reveals existence. */
  app.post("/api/device/request", async (request) => {
    await turnstile(request);
    await requestDeviceAccess(database, { email: str(request.body, "email"), ip: ipOf(request), now: now() });
    return { ok: true };
  });

  app.post("/api/signup", async (request) => {
    const body = request.body;
    const deviceToken = readDevice(request);
    const personId = id(body, "personId");
    const email = optStr(body, "email", 200) ?? null;
    if (!(await devicePersons(database, deviceToken, now())).some((p) => p.id === personId)) await turnstile(request);
    const days = (body as { days?: unknown }).days;
    // Collect mode: several days at once, one result per day.
    const outcome = Array.isArray(days)
      ? { days: await signUpMemberDays(database, { personId, days: days.map(dayReport), email, note: optStr(body, "note"), deviceToken, language: language(body), ip: ipOf(request), now: now() }) }
      : { status: (await signUpMember(database, {
        mode: "direct", personId, shiftId: id(body, "shiftId"), email, note: optStr(body, "note"), deviceToken, language: language(body), ip: ipOf(request), now: now(),
      })).result.status };
    // "Dieses Gerät merken": a 24 h link to the typed address; the sign-up stands either way.
    let verifyMail = false;
    if ((body as { remember?: unknown }).remember === true && email) {
      // The sign-up stands either way; the answer says no link went out, the log says why.
      verifyMail = await requestDeviceVerification(database, { personId, email, language: language(body), ip: ipOf(request), now: now() }).then(() => true, (error: unknown) => {
        const why = `Geräte-Link nach der Anmeldung nicht verschickt: ${error instanceof Error ? error.message : String(error)}`;
        if (error instanceof ValidationError) request.log.warn(why);
        else request.log.error(why);
        return false;
      });
    }
    return { ...outcome, verifyMail };
  });

  app.post("/api/guest", async (request) => {
    await turnstile(request);
    const body = request.body;
    return startGuest(database, {
      firstName: str(body, "firstName", 60), lastName: str(body, "lastName", 60), email: str(body, "email"),
      signup: (body as { day?: unknown }).day === undefined
        ? { mode: "direct", shiftId: id(body, "shiftId"), note: optStr(body, "note") }
        : { mode: "collect", ...dayReport((body as { day: unknown }).day), note: optStr(body, "note") },
      language: language(body), ip: ipOf(request), now: now(),
    });
  });
  app.post("/api/guest/send", async (request) => {
    await sendGuestLink(database, { handle: str(request.body, "handle", 100), language: language(request.body), now: now() });
    return { ok: true };
  });
  app.post("/api/guest/recover", async (request) => {
    const choice = (request.body as { choice?: unknown } | null)?.choice;
    if (typeof choice !== "number" || !Number.isSafeInteger(choice) || choice < 0) throw new ValidationError("Ungültige Anfrage.");
    await requestRecovery(database, { handle: str(request.body, "handle", 100), choice, language: language(request.body), ip: ipOf(request), now: now() });
    return { ok: true };
  });

  // Link pages: the token comes from the URL fragment in the POST body, never in a URL (logs).
  app.post("/api/link/inspect", async (request) => {
    const purpose = str(request.body, "purpose", 20);
    const token = str(request.body, "token", 100);
    if (purpose === "manage") {
      const t = await inspectToken(database, token, "manage", now());
      if (!t?.registrationId) return { valid: false };
      // Any season: a link for next year's event works too, and one from before the season change.
      const [registration] = await memberRegistrations(database, { personIds: [t.personId], registrationId: t.registrationId, now: now() });
      return { valid: true, label: t.label, registration: registration ?? null };
    }
    if (!PURPOSES.includes(purpose as Purpose)) throw new ValidationError("Ungültige Anfrage.");
    if (purpose === "guest_verify" || purpose === "recovery") {
      const p = await inspectPendingToken(database, token, purpose, now());
      return p ? { valid: true, label: p.label, preview: p.preview } : { valid: false };
    }
    const t = await inspectToken(database, token, purpose as Exclude<Purpose, "guest_verify" | "recovery">, now());
    if (!t) return { valid: false };
    if (purpose === "verify_device") {
      const existing = await devicePersons(database, readDevice(request), now());
      return { valid: true, label: t.label, existingLabels: existing.map((p) => p.label), alreadyKnown: existing.some((p) => p.id === t.personId) };
    }
    return { valid: true, label: t.label };
  });

  app.post("/api/link/redeem", async (request, reply) => {
    const purpose = str(request.body, "purpose", 20);
    const token = str(request.body, "token", 100);
    const input = { token, deviceToken: readDevice(request), ip: ipOf(request), now: now() };
    switch (purpose) {
      case "verify_device": {
        const done = await verifyDevice(database, input);
        if (!done) return { ok: false };
        setDevice(reply, done.deviceToken, DEVICE_MS);
        return { ok: true };
      }
      case "not_me":
        return { ok: (await notMe(database, input)) !== null };
      case "guest_verify":
      case "recovery": {
        const done = purpose === "guest_verify" ? await verifyGuest(database, input) : await recover(database, input);
        if (!done) return { ok: false };
        setDevice(reply, done.deviceToken, DEVICE_MS);
        const signup = "error" in done.signup ? { error: done.signup.error } : { status: done.signup.result.status };
        return { ok: true, personId: done.personId, signup, offerEmail: "typedEmail" in done ? done.typedEmail : null };
      }
      case "add_email":
        return { ok: (await confirmAddEmail(database, { token, ip: input.ip, now: input.now })) !== null };
      default:
        throw new ValidationError("Ungültige Anfrage.");
    }
  });

  /** "Austragen" from a management link (no verified device needed). */
  app.post("/api/link/cancel", async (request) => {
    await cancelAsMember(database, { registrationId: id(request.body, "registrationId"), manageToken: str(request.body, "token", 100), language: language(request.body), now: now() });
    return { ok: true };
  });

  /** "Meine Einsätze": only with a verified device. */
  app.get("/api/my", async (request) => {
    const persons = await devicePersons(database, readDevice(request), now());
    if (persons.length === 0) return { persons, registrations: [], teams: [] };
    const season = await currentSeason(database);
    const ids = persons.map((p) => p.id);
    const registrations = await memberRegistrations(database, { personIds: ids, season, now: now() });
    // Only IC players have a team; a family in one team sees it once. Team sums only, no teammates.
    return { persons, registrations, teams: await memberTeams(database, ids, now()) };
  });

  app.post("/api/my/cancel", async (request) => {
    await cancelAsMember(database, { registrationId: id(request.body, "registrationId"), deviceToken: readDevice(request), language: language(request.body), now: now() });
    return { ok: true };
  });

  /** "In den Kalender": a plain GET serving text/calendar, so iOS offers "Add to Calendar" (a blob download lands in Files). */
  app.get("/api/my/calendar/:registrationId", async (request, reply) => {
    const registrationId = id({ registrationId: Number((request.params as { registrationId: string }).registrationId) }, "registrationId");
    const persons = await devicePersons(database, readDevice(request), now());
    const [registration] = persons.length === 0 ? [] : await memberRegistrations(database, { personIds: persons.map((p) => p.id), registrationId, now: now() });
    if (registration?.status !== "registered") return reply.code(404).send({ error: "Kein Einsatz für dieses Gerät." });
    return reply
      .type("text/calendar; charset=utf-8")
      .header("content-disposition", `attachment; filename="tcw-helfereinsatz-${registrationId}.ics"`)
      .send(icsCalendar(helferCalendarEntry(registration), now()));
  });

  app.get("/api/team/:personId", async (request) => {
    const personId = Number((request.params as { personId: string }).personId);
    if (!Number.isSafeInteger(personId)) throw new ValidationError("Ungültige Anfrage.");
    await knownPerson(request, personId);
    return { team: await memberTeam(database, personId, now()) };
  });

  /** "Diese Adresse künftig auch erkennen?": a link to the typed address, for a person this device knows. */
  app.post("/api/add-email", async (request) => {
    const personId = id(request.body, "personId");
    await knownPerson(request, personId);
    await requestAddEmail(database, { personId, email: str(request.body, "email"), deviceToken: readDevice(request), language: language(request.body), now: now() });
    return { ok: true };
  });

  app.post("/api/forget", async (request, reply) => {
    const token = readDevice(request);
    if (token) await forgetDevice(database, token);
    setDevice(reply, "", 0);
    return { ok: true };
  });

  if (existsSync(config.webDist)) {
    await app.register(fastifyStatic, { root: config.webDist });
    // Client-side routes (link pages, tabs) all load the app shell.
    app.setNotFoundHandler((request, reply) => {
      if (request.method === "GET" && !request.url.startsWith("/api/")) return reply.sendFile("index.html");
      return reply.code(404).send({ error: "Not Found" });
    });
  } else {
    app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: "Not Found" }));
  }
  return app;
}
