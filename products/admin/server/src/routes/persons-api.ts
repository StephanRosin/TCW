/**
 * Personen (module "persons"): list, merge, Fairgate import. The file travels as base64 in JSON
 * (no multipart plugin needed; the server's 2 MiB body limit is far above a club export) and is
 * neither logged nor stored: only name and email reach the database, the audit gets counts.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { audit, clientIp, type Actor, type AuthDb } from "@tcw/auth";
import { anonymisePerson, applyImport, listPersons, mergePersons, parseFairgateContacts, personData, previewImport, ValidationError, type TcwDb } from "@tcw/core";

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

function rowsOf(body: unknown, field: "create" | "link"): number[] {
  const rows = (body as Record<string, unknown>)[field] ?? [];
  if (!Array.isArray(rows) || !rows.every((n) => Number.isInteger(n))) throw new ValidationError("Ungültige Zeilenauswahl.");
  return rows as number[];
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
    const result = await applyImport(database, contacts, { create: rowsOf(request.body, "create"), link: rowsOf(request.body, "link") });
    // The import is committed: a failing audit write must not turn it into an error for the admin.
    await audit(authDb, new Date(), actorOf(request), "persons.import", undefined,
      `rows=${contacts.length},linked=${result.linked},created=${result.created}`)
      .catch((error: Error) => request.log.error(`Audit persons.import fehlgeschlagen: ${error.message}`));
    return result;
  });

  app.post("/api/persons/merge", write, async (request) => {
    const body = (request.body ?? {}) as { from?: unknown; into?: unknown };
    const from = idOf(body.from);
    const into = idOf(body.into);
    await mergePersons(database, from, into, { adminId: request.admin!.userId });
    await audit(authDb, new Date(), actorOf(request), "persons.merge", `person:${from}`, `into=person:${into}`)
      .catch((error: Error) => request.log.error(`Audit persons.merge fehlgeschlagen: ${error.message}`));
    return { ok: true };
  });

  // revDSG: Auskunft is a read of personal data, so it is audited like a change.
  app.get("/api/persons/:id/data", write, async (request) => {
    const id = idOf(Number((request.params as { id?: string }).id));
    const data = await personData(database, id);
    await audit(authDb, new Date(), actorOf(request), "persons.export", `person:${id}`, "")
      .catch((error: Error) => request.log.error(`Audit persons.export fehlgeschlagen: ${error.message}`));
    return data;
  });

  app.post("/api/persons/:id/anonymise", write, async (request) => {
    const id = idOf(Number((request.params as { id?: string }).id));
    const result = await anonymisePerson(database, { personId: id, adminId: request.admin!.userId, now: new Date() });
    await audit(authDb, new Date(), actorOf(request), "persons.anonymise", `person:${id}`, `cancelled=${result.cancelled}`)
      .catch((error: Error) => request.log.error(`Audit persons.anonymise fehlgeschlagen: ${error.message}`));
    return result;
  });
}
