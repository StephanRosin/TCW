/** Every app's language files have the same keys, and plural keys always have their `.other` form. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { SUPPORTED_LANGUAGES } from "@tcw/shared";

const products = join(import.meta.dirname, "../../../products");
const dirs = readdirSync(products).map((p) => join(products, p, "web/public/i18n")).filter((d) => existsSync(d));

test("i18n directories are found", () => assert.ok(dirs.length >= 3));

for (const dir of dirs) {
  test(`same keys in all languages: ${dir.split("/products/")[1]}`, () => {
    const keys = SUPPORTED_LANGUAGES.map((l) => Object.keys(JSON.parse(readFileSync(join(dir, `${l}.json`), "utf8")) as object).sort());
    for (const [i, k] of keys.entries()) assert.deepEqual(k, keys[0], `${SUPPORTED_LANGUAGES[i]} differs from de`);
    for (const k of keys[0]!.filter((x) => x.endsWith(".one"))) assert.ok(keys[0]!.includes(k.replace(/\.one$/, ".other")), k);
  });
}
