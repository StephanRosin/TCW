import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import Fastify from "fastify";
import { registerPlanning } from "./planning.js";

test("Planung prüft die Anmeldung vor dem Dateizugriff und erlaubt nur die Skripte der Folien", async (t) => {
  const app = Fastify();
  const dir = await mkdtemp(join(tmpdir(), "waidcup-test-"));
  t.after(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });
  const file = join(dir, "slides.html");
  const url = "/api/waidcup/admin/planung-2027";
  let authenticated = false;
  app.addHook("onSend", async (_, reply, body) => {
    reply.header("Content-Security-Policy", "default-src 'self'");
    return body;
  });
  registerPlanning(app, () => authenticated, file);
  assert.equal((await app.inject(url)).statusCode, 401);
  authenticated = true;
  assert.equal((await app.inject(url)).statusCode, 503);
  const script = "\nstart();\n";
  const html = `<script type="application/json">{}</script><script>${script}</script>`;
  await writeFile(file, html.replaceAll("\n", "\r\n"));
  const result = await app.inject(url);
  assert.equal(result.statusCode, 200);
  assert.equal(result.body, html);
  const policy = result.headers["content-security-policy"];
  const hash = createHash("sha256").update(script).digest("base64");
  assert.ok(String(policy).includes(`script-src 'sha256-${hash}';`));
  authenticated = false;
  assert.equal((await app.inject(url)).statusCode, 401);
});
