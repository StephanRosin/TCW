import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";

const PRESENTATION = join(homedir(), "waidcup-planung", "Waidcup-2027.html");

// Nur die vom Betreiber installierte Offline-Datei liefert ausführbare Skripte.
// Der JSON-Block mit dem Sitzungsstand ist kein Skript.
function presentationPolicy(html: string): string {
  const hashes = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g), ([, script]) => {
    const hash = createHash("sha256").update(script!).digest("base64");
    return `'sha256-${hash}'`;
  });
  return [
    "default-src 'none'",
    `script-src ${hashes.join(" ")}`,
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
  ].join("; ");
}

export function registerPlanning(
  app: FastifyInstance,
  canOpen: (request: FastifyRequest) => boolean,
  file = PRESENTATION,
): void {
  app.get("/api/waidcup/admin/planung-2027", {
    // Der globale onSend-Hook hat die allgemeine CSP zu diesem Zeitpunkt bereits gesetzt.
    onSend: async (_request, reply, payload) => {
      if (reply.statusCode === 200 && typeof payload === "string") {
        reply.header("Content-Security-Policy", presentationPolicy(payload));
      }
      return payload;
    },
  }, async (request, reply) => {
    if (!canOpen(request)) return reply.code(401).send({ error: "Nicht angemeldet." });
    try {
      const html = await readFile(file, "utf8");
      return reply.type("text/html; charset=utf-8").send(html.replaceAll("\r\n", "\n"));
    } catch (error) {
      request.log.error(error, "Waidcup-Präsentation nicht lesbar");
      return reply.code(503).type("text/plain").send("Die Präsentation ist momentan nicht verfügbar.");
    }
  });
}
