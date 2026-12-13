/** Every app's language files have the same keys, and plural keys always have their `.other` form. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { KNOWN_TEXT_REPLACEMENTS, SUPPORTED_LANGUAGES } from "@tcw/shared";

const products = join(import.meta.dirname, "../../../products");
const dirs = readdirSync(products).map((p) => join(products, p, "web/public/i18n")).filter((d) => existsSync(d));

dirs.push(join(import.meta.dirname, "helferpunkte"));

test("i18n directories are found", () => assert.ok(dirs.length >= 3));

for (const dir of dirs) {
  test(`same keys in all languages: ${dir.replace(products, "")}`, () => {
    const keys = SUPPORTED_LANGUAGES.map((l) => Object.keys(JSON.parse(readFileSync(join(dir, `${l}.json`), "utf8")) as object).sort());
    for (const [i, k] of keys.entries()) assert.deepEqual(k, keys[0], `${SUPPORTED_LANGUAGES[i]} differs from de`);
    for (const k of keys[0]!.filter((x) => x.endsWith(".one"))) assert.ok(keys[0]!.includes(k.replace(/\.one$/, ".other")), k);
    // Same {placeholders} per key, so no language silently drops a value.
    const files = SUPPORTED_LANGUAGES.map((l) => JSON.parse(readFileSync(join(dir, `${l}.json`), "utf8")) as Record<string, string>);
    const holes = (text: string): string => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
    for (const k of keys[0]!) for (const [i, f] of files.entries()) assert.equal(holes(f[k]!), holes(files[0]![k]!), `${SUPPORTED_LANGUAGES[i]} ${k}`);
  });
}

// Apps that translate team names (translateKnown) need every glossary key, or the key itself shows up.
for (const app of ["spielbetrieb", "helfer", "helferpunkte"]) {
  test(`glossary keys for team names: ${app}`, () => {
    const de = JSON.parse(readFileSync(join(products, app, "web/public/i18n/de.json"), "utf8")) as Record<string, string>;
    const missing = KNOWN_TEXT_REPLACEMENTS.map((r) => r.key).filter((k) => !(k in de));
    assert.deepEqual(missing, []);
  });
}
