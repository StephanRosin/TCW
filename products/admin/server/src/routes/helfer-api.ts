/**
 * Helfer planner (module "helfer", C6b): collect-mode days, assigning helpers to shifts and tasks,
 * publishing the plan (queues the assignment mails), the task catalogue and per-shift task needs.
 * C7a: events with their days, shifts and availability windows. C7b: registrations and status changes.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { audit, clientIp, type Actor, type AuthDb } from "@tcw/auth";
import {
  adminAddRegistration, adminChangeStatus, adminEvents, assign, eventRegistrations, findPersons, moveRegistration, registrationsCsv, registrationsCsvFilename, copyEvent, copyNeeds, deleteDay, deleteEvent, deleteShift, deleteWindow, listTasks, plannerDay, plannerEvents, publishDay,
  createEventPlan, saveDay, saveEvent, saveShift, saveTask, saveWindow, setShiftNeeds, ValidationError, type TcwDb,
} from "@tcw/core";

interface HelferDependencies {
  database: TcwDb;
  authDb: AuthDb;
  trustedProxy: string;
}

const MAX_ID = 2_147_483_647;

function idOf(value: unknown): number {
  const n = typeof value === "string" && /^\d{1,10}$/.test(value) ? Number(value) : value;
  if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > MAX_ID) throw new ValidationError("Ungültige ID.");
  return n as number;
}
const optId = (value: unknown): number | null => (value === null || value === undefined ? null : idOf(value));
const body = (request: FastifyRequest): Record<string, unknown> => (request.body ?? {}) as Record<string, unknown>;
const param = (request: FastifyRequest, key: string): number => idOf((request.params as Record<string, unknown>)[key]);

const str = (value: unknown, label: string): string => {
  if (typeof value !== "string") throw new ValidationError(`${label} fehlt.`);
  return value;
};
const optStr = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const int = (value: unknown, label: string): number => {
  // Ausserhalb von int4 wuerde PostgreSQL mit einem Serverfehler antworten.
  if (!Number.isInteger(value) || Math.abs(value as number) > MAX_ID) throw new ValidationError(`${label}: ganze Zahl angeben.`);
  return value as number;
};
const optInt = (value: unknown, label: string): number | null => (value === null || value === undefined ? null : int(value, label));
const sortOf = (value: unknown): number => {
  const n = optInt(value, "Reihenfolge") ?? 0;
  if (n < 0 || n > 10_000) throw new ValidationError("Reihenfolge: 0 bis 10000.");
  return n;
};
const bool = (value: unknown, label: string): boolean => {
  if (typeof value !== "boolean") throw new ValidationError(`${label}: ja oder nein angeben.`);
  return value;
};

function seasonOf(request: FastifyRequest): number {
  const season = Number((request.query as { season?: string }).season ?? new Date().getFullYear());
  if (!Number.isInteger(season) || season < 2000 || season > 2100) throw new ValidationError("Ungültige Saison.");
  return season;
}

function needsOf(value: unknown): { taskId: number; count: number }[] {
  if (!Array.isArray(value) || value.length > 30) throw new ValidationError("Ungültiger Bedarf.");
  return value.map((n: { taskId?: unknown; count?: unknown }) => {
    if (!Number.isInteger(n?.count)) throw new ValidationError("Ungültiger Bedarf.");
    return { taskId: idOf(n.taskId), count: n.count as number };
  });
}

function eventOf(b: Record<string, unknown>) {
  const close = b.signupsCloseAt === null || b.signupsCloseAt === undefined ? null : new Date(str(b.signupsCloseAt, "Anmeldeschluss"));
  if (close && Number.isNaN(close.getTime())) throw new ValidationError("Ungültiger Anmeldeschluss.");
  if (typeof b.points !== "number") throw new ValidationError("Punkte fehlen.");
  return {
    id: b.id === undefined ? undefined : idOf(b.id), season: int(b.season, "Saison"), name: str(b.name, "Name"),
    description: optStr(b.description), location: optStr(b.location), link: optStr(b.link), points: b.points, mode: b.mode as "direct" | "collect",
    visible: bool(b.visible, "Sichtbar"), cancelCutoffHours: int(b.cancelCutoffHours, "Abmeldefrist"), signupsCloseAt: close,
  };
}

function rows(value: unknown, limit: number): Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length > limit || value.some((v) => !v || typeof v !== "object" || Array.isArray(v))) {
    throw new ValidationError("Ungültiger Einsatzplan.");
  }
  return value;
}

function slotOf(s: Record<string, unknown>) {
  return { label: str(s.label, "Bezeichnung"), starts: str(s.starts, "Beginn"), ends: str(s.ends, "Ende") };
}

export function registerHelferRoutes(app: FastifyInstance, { database, authDb, trustedProxy }: HelferDependencies): void {
  const read = { config: { auth: { module: "helfer", level: "read" } } } as const;
  const write = { config: { auth: { module: "helfer", level: "write" } } } as const;
  const actorOf = (request: FastifyRequest): Actor =>
    ({ userId: request.admin!.userId, label: `user:${request.admin!.userId}`, ip: clientIp(request, trustedProxy) });
  // The change is committed: a failing audit write must not turn it into an error for the admin.
  const record = (request: FastifyRequest, action: string, target: string, detail = ""): Promise<void> =>
    audit(authDb, new Date(), actorOf(request), action, target, detail)
      .catch((error: Error) => request.log.error(`Audit ${action} fehlgeschlagen: ${error.message}`));

  app.get("/api/helfer/seasons", read, async () => ({
    seasons: (await database.selectFrom("season").select(["year", "is_current"]).orderBy("year", "desc").execute())
      .map((s) => ({ year: s.year, current: s.is_current })),
  }));

  app.get("/api/helfer/planner", read, async (request) => ({ events: await plannerEvents(database, seasonOf(request)) }));

  app.get("/api/helfer/days/:dayId/plan", read, async (request) => plannerDay(database, param(request, "dayId")));

  app.post("/api/helfer/assign", write, async (request) => {
    const b = body(request);
    const registrationId = idOf(b.registrationId);
    await assign(database, {
      registrationId, shiftId: optId(b.shiftId), taskId: optId(b.taskId), override: b.override === true, adminId: request.admin!.userId, now: new Date(),
    });
    return { ok: true };
  });

  app.post("/api/helfer/days/:dayId/publish", write, async (request) => {
    const dayId = param(request, "dayId");
    const result = await publishDay(database, { dayId, adminId: request.admin!.userId, now: new Date() });
    await record(request, "helfer.publish", `day:${dayId}`, `assigned=${result.assigned},changed=${result.changed}`);
    return result;
  });

  app.get("/api/helfer/tasks", read, async () => ({ tasks: await listTasks(database) }));

  app.post("/api/helfer/tasks", write, async (request) => {
    const b = body(request);
    if (typeof b.name !== "string") throw new ValidationError("Bitte einen Namen angeben.");
    // NUL lehnt PostgreSQL in text ab; ohne diese Pruefung waere es ein Serverfehler.
    if ([b.name, b.description, b.colour].some((v) => typeof v === "string" && v.includes("\0"))) throw new ValidationError("Aufgabe: ungültiges Zeichen.");
    const id = await saveTask(database, {
      id: b.id === undefined ? undefined : idOf(b.id), name: b.name,
      description: typeof b.description === "string" ? b.description.slice(0, 500) : undefined,
      colour: typeof b.colour === "string" ? b.colour.slice(0, 40) : null,
      active: b.active !== false, sort: sortOf(b.sort),
    });
    await record(request, "helfer.task", `task:${id}`);
    return { id };
  });

  app.put("/api/helfer/shifts/:shiftId/needs", write, async (request) => {
    const shiftId = param(request, "shiftId");
    await setShiftNeeds(database, shiftId, needsOf(body(request).needs));
    await record(request, "helfer.needs", `shift:${shiftId}`);
    return { ok: true };
  });

  app.post("/api/helfer/days/:dayId/copy-needs", write, async (request) => {
    const dayId = param(request, "dayId");
    const fromDayId = idOf(body(request).fromDayId);
    // One transaction: either all matching shifts got their needs (recorded here) or none did.
    const copied = await copyNeeds(database, fromDayId, dayId);
    await record(request, "helfer.needs", `day:${dayId}`, `from=day:${fromDayId} copied=${copied}`);
    return { copied };
  });

  app.get("/api/helfer/events", read, async (request) => ({ events: await adminEvents(database, seasonOf(request)) }));

  app.post("/api/helfer/events", write, async (request) => {
    const b = body(request);
    const id = await saveEvent(database, eventOf(b));
    await record(request, "helfer.event", `event:${id}`);
    return { id };
  });

  app.post("/api/helfer/event-plans", write, async (request) => {
    const b = body(request);
    const event = eventOf(b);
    const days = rows(b.days, 366).map((d) => ({
      day: str(d.day, "Datum"), need: optInt(d.need, "Bedarf"),
      windows: rows(d.windows, 100).map(slotOf),
      shifts: rows(d.shifts, 100).map((s) => ({
        ...slotOf(s), min: int(s.min, "Minimum"), max: int(s.max, "Maximum"), sourceShiftId: optId(s.sourceShiftId) ?? undefined,
      })),
    }));
    const id = await createEventPlan(database, event, days);
    await record(request, "helfer.event", `event:${id}`, event.visible ? "published" : "draft");
    return { id };
  });

  app.post("/api/helfer/events/:id/copy", write, async (request) => {
    const from = param(request, "id");
    const b = body(request);
    const id = await copyEvent(database, { fromEventId: from, season: int(b.season, "Saison"), name: str(b.name, "Name") });
    await record(request, "helfer.event.copy", `event:${id}`, `from event:${from}`);
    return { id };
  });

  app.delete("/api/helfer/events/:id", write, async (request) => {
    const id = param(request, "id");
    await deleteEvent(database, id);
    await record(request, "helfer.event.delete", `event:${id}`);
    return { ok: true };
  });

  app.post("/api/helfer/days", write, async (request) => {
    const b = body(request);
    const id = await saveDay(database, {
      id: b.id === undefined ? undefined : idOf(b.id), eventId: idOf(b.eventId), day: str(b.day, "Datum"), need: optInt(b.need, "Bedarf"),
    }, new Date());
    await record(request, "helfer.day", `day:${id}`);
    return { id };
  });

  app.delete("/api/helfer/days/:id", write, async (request) => {
    const id = param(request, "id");
    await deleteDay(database, id);
    await record(request, "helfer.day.delete", `day:${id}`);
    return { ok: true };
  });

  app.post("/api/helfer/shifts", write, async (request) => {
    const b = body(request);
    const id = await saveShift(database, {
      id: b.id === undefined ? undefined : idOf(b.id), dayId: idOf(b.dayId), label: str(b.label, "Bezeichnung"),
      starts: str(b.starts, "Beginn"), ends: str(b.ends, "Ende"), min: int(b.min, "Minimum"), max: int(b.max, "Maximum"), sort: sortOf(b.sort),
    }, new Date());
    await record(request, "helfer.shift", `shift:${id}`);
    return { id };
  });

  app.delete("/api/helfer/shifts/:id", write, async (request) => {
    const id = param(request, "id");
    await deleteShift(database, id, new Date());
    await record(request, "helfer.shift.delete", `shift:${id}`);
    return { ok: true };
  });

  app.post("/api/helfer/windows", write, async (request) => {
    const b = body(request);
    const id = await saveWindow(database, {
      id: b.id === undefined ? undefined : idOf(b.id), dayId: idOf(b.dayId), label: str(b.label, "Bezeichnung"),
      starts: str(b.starts, "Beginn"), ends: str(b.ends, "Ende"), sort: sortOf(b.sort),
    });
    await record(request, "helfer.window", `window:${id}`);
    return { id };
  });

  app.delete("/api/helfer/windows/:id", write, async (request) => {
    const id = param(request, "id");
    await deleteWindow(database, id);
    await record(request, "helfer.window.delete", `window:${id}`);
    return { ok: true };
  });

  app.get("/api/helfer/events/:id/registrations", read, async (request) => ({ registrations: await eventRegistrations(database, param(request, "id")) }));

  // Holds addresses: audited like a change. The name is ASCII-only, safe in the header.
  app.get("/api/helfer/events/:id/registrations.csv", read, async (request, reply) => {
    const id = param(request, "id");
    const csv = await registrationsCsv(database, id);
    const ev = await database.selectFrom("event").select(["name", "season"]).where("id", "=", id).executeTakeFirst();
    const filename = ev ? registrationsCsvFilename(ev.name, ev.season, id) : `anmeldungen-anlass-${id}.csv`;
    await record(request, "helfer.export", `event:${id}`);
    return reply.header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", `attachment; filename="${filename}"`).send(csv);
  });

  app.post("/api/helfer/registrations/status", write, async (request) => {
    const b = body(request);
    if (!Array.isArray(b.registrationIds) || b.registrationIds.length > 500) throw new ValidationError("1 bis 500 Anmeldungen auswählen.");
    if (typeof b.to !== "string") throw new ValidationError("Ungültiger Status.");
    const results = await adminChangeStatus(database, {
      registrationIds: b.registrationIds.map(idOf), to: b.to, adminId: request.admin!.userId, now: new Date(), overCapacity: b.overCapacity === true,
    });
    const done = results.filter((r) => r.ok).map((r) => r.id);
    if (done.length > 0) await record(request, "helfer.status", `registrations:${done.join(",")}`, `to=${String(b.to)}`);
    return { results };
  });

  app.post("/api/helfer/registrations/:id/move", write, async (request) => {
    const id = param(request, "id");
    const b = body(request);
    const result = await moveRegistration(database, {
      registrationId: id, toShiftId: idOf(b.toShiftId), adminId: request.admin!.userId, now: new Date(), overCapacity: b.overCapacity === true,
    });
    await record(request, "helfer.move", `registration:${id}`, `shift=${String(b.toShiftId)}`);
    return result;
  });

  // Only the add form uses it, and it lists every active person: write level.
  app.get("/api/helfer/persons", write, async (request) => {
    const query = request.query as { q?: unknown; season?: unknown };
    const season = query.season === undefined ? undefined : seasonOf(request);
    return { persons: await findPersons(database, typeof query.q === "string" ? query.q.slice(0, 100) : "", season) };
  });

  app.post("/api/helfer/registrations", write, async (request) => {
    const b = body(request);
    const shiftId = optInt(b.shiftId, "Schicht") ?? undefined;
    const dayId = optInt(b.dayId, "Tag") ?? undefined;
    if (b.newPerson !== undefined && b.personId !== undefined) throw new ValidationError("Bitte eine Person wählen oder neu anlegen, nicht beides.");
    const newPerson = optStr(b.newPerson)?.slice(0, 200);
    const personId = newPerson === undefined ? idOf(b.personId) : undefined;
    const status = optStr(b.status) ?? "";
    const result = await adminAddRegistration(database, {
      personId, newPerson, shiftId, dayId, status, adminId: request.admin!.userId, now: new Date(), overCapacity: b.overCapacity === true,
    });
    if (newPerson !== undefined) await record(request, "helfer.person.create", `person:${result.personId}`, "extern");
    await record(request, "helfer.add", `registration:${result.id}`, `person=${result.personId},status=${status}`);
    return result;
  });
}
