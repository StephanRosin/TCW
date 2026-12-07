/**
 * Helfer planner (module "helfer", C6b): collect-mode days, assigning helpers to shifts and tasks,
 * publishing the plan (queues the assignment mails), the task catalogue and per-shift task needs.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { audit, clientIp, type Actor, type AuthDb } from "@tcw/auth";
import {
  assign, copyNeeds, listTasks, plannerDay, plannerEvents, publishDay, saveTask, setShiftNeeds, ValidationError, type TcwDb,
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

function needsOf(value: unknown): { taskId: number; count: number }[] {
  if (!Array.isArray(value) || value.length > 30) throw new ValidationError("Ungültiger Bedarf.");
  return value.map((n: { taskId?: unknown; count?: unknown }) => {
    if (!Number.isInteger(n?.count)) throw new ValidationError("Ungültiger Bedarf.");
    return { taskId: idOf(n.taskId), count: n.count as number };
  });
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

  app.get("/api/helfer/planner", read, async (request) => {
    const season = Number((request.query as { season?: string }).season ?? new Date().getFullYear());
    if (!Number.isInteger(season) || season < 2000 || season > 2100) throw new ValidationError("Ungültige Saison.");
    return { events: await plannerEvents(database, season) };
  });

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
    const id = await saveTask(database, {
      id: b.id === undefined ? undefined : idOf(b.id), name: b.name,
      description: typeof b.description === "string" ? b.description.slice(0, 500) : undefined,
      colour: typeof b.colour === "string" ? b.colour.slice(0, 40) : null,
      active: b.active !== false, sort: Number.isInteger(b.sort) ? (b.sort as number) : 0,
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
    const copied = await copyNeeds(database, idOf(body(request).fromDayId), dayId);
    await record(request, "helfer.needs", `day:${dayId}`, `copied=${copied}`);
    return { copied };
  });
}
