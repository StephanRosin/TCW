/** Every message the member app can show from the server has a translation in all language files (looked up as "server.<text>"). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SUPPORTED_LANGUAGES } from "@tcw/shared";

const root = join(import.meta.dirname, "../../../..");
const read = (path: string): string => readFileSync(join(root, path), "utf8");
const SOURCES = [
  "packages/core/src/services/helfer/guests.ts",
  "packages/core/src/services/helfer/identity.ts",
  "packages/core/src/services/helfer/registrations.ts",
  "products/helfer/server/src/app.ts",
  "products/helfer/web/src/api.ts",
];

function messages(): Set<string> {
  const found = new Set<string>();
  for (const source of SOURCES) {
    const code = read(source);
    // Thrown errors, message constants and { error: "…" } replies; template strings would need their own keys.
    for (const m of code.matchAll(/(?:ValidationError|ConflictError)\(\s*`/g)) assert.fail(`template message in ${source} at ${m.index}`);
    for (const m of code.matchAll(/(?:ValidationError|ConflictError)\(\s*"([^"]+)"/g)) found.add(m[1]!);
    // Full sentences only: app.ts keeps a TOO_MANY prefix ("Zu viele Versuche") to spot 429s, which is no message.
    for (const m of code.matchAll(/^(?:export )?const (?:TOO_MANY|SIGNUPS_CLOSED|GENERIC_ERROR) = "([^"]+\.)"/gm)) found.add(m[1]!);
    for (const m of code.matchAll(/error: (?:status === 429 \? )?"([^"]+)"(?: : "([^"]+)")?/g)) for (const text of [m[1], m[2]]) if (text && text !== "Not Found") found.add(text);
  }
  return found;
}

test("the whole-day text the member app maps is still the server's", () => {
  const literal = /export const WHOLE_DAY = "([^"]+)"/.exec(read("products/helfer/web/src/My.tsx"))?.[1];
  assert.ok(literal, "WHOLE_DAY in My.tsx");
  assert.match(read("packages/core/src/services/helfer/member-views.ts"), new RegExp(`whole_day \\? "${literal}"`));
});

test("server messages are translated", () => {
  const all = messages();
  assert.ok(all.size >= 30, `only ${all.size} messages found`);
  for (const language of SUPPORTED_LANGUAGES) {
    const file = JSON.parse(read(`products/helfer/web/public/i18n/${language}.json`)) as Record<string, string>;
    const missing = [...all].filter((m) => file[`server.${m}`] === undefined);
    assert.deepEqual(missing, [], `${language}.json`);
  }
});
