/**
 * Personen (module "persons"): list, merge, Fairgate import. The file travels as base64 in JSON
 * (no multipart plugin needed; the default 1 MB body limit is far above a club export) and is
 * neither logged nor stored: only name and email reach the database, the audit gets counts.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { audit, clientIp, type Actor, type AuthDb } from "@tcw/auth";
import { applyImport, listPersons, mergePersons, parseFairgateContacts, previewImport, ValidationError, type TcwDb } from "@tcw/core";

interface PersonsDependencies {
  database: TcwDb;
  authDb: AuthDb;
  trustedProxy: string;
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

function fileOf(body: unknown): Buffer {
  const file = (body as { file?: unknown } | null)?.file;
  if (typeof file !== "string" || !BASE64.test(file)) throw new ValidationError("Keine Datei erhalten.");
  return Buffer.from(file, "base64");
}

function rowsOf(body: unknown): number[] {
  const create = (body as { create?: unknown }).create ?? [];
  if (!Array.isArray(create) || !create.every((n) => Number.isInteger(n))) throw new ValidationError("Ungültige Zeilenauswahl.");
  return create as number[];
}

function idOf(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 2_147_483_647) throw new ValidationError("Ungültige Personen-ID.");
  return value as number;
}

export function registerPersonsRoutes(app: FastifyInstance, { database, authDb, trustedProxy }: PersonsDependencies): void {
  const read = { config: { auth: { module: "persons", level: "read" } } } as const;
  const write = { config: { auth: { module: "persons", level: "write" } } } as const;
  const actorOf = (request: FastifyRequest): Actor =>
    ({ userId: request.admin!.userId, label: `user:${request.admin!.userId}`, ip: clientIp(request, trustedProxy) });

  app.get("/api/persons", read, async () => ({ items: await listPersons(database) }));

  app.post("/api/persons/import/preview", write, async (request) => ({ items: await previewImport(database, fileOf(request.body)) }));

  app.post("/api/persons/import/apply", write, async (request) => {
    const contacts = await parseFairgateContacts(fileOf(request.body));
    const result = await applyImport(database, contacts, rowsOf(request.body));
    await audit(authDb, new Date(), actorOf(request), "persons.import", undefined,
      `rows=${contacts.length},linked=${result.linked},created=${result.created}`);
    return result;
  });

  app.post("/api/persons/merge", write, async (request) => {
    const body = (request.body ?? {}) as { from?: unknown; into?: unknown };
    const from = idOf(body.from);
    const into = idOf(body.into);
    await mergePersons(database, from, into);
    await audit(authDb, new Date(), actorOf(request), "persons.merge", `person:${from}`, `into=person:${into}`);
    return { ok: true };
  });
}
