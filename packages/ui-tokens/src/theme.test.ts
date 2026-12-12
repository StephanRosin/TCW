import { test } from "node:test";
import assert from "node:assert/strict";
import { cookieFor, themeFromStored } from "./theme.js";

test("stored themes: new names kept, old names mapped, none = system setting", () => {
  assert.equal(themeFromStored("dunkel", false), "dunkel");
  assert.equal(themeFromStored("hell", true), "hell");
  for (const old of ["nacht", "night", "schiefer"]) assert.equal(themeFromStored(old, false), "dunkel");
  for (const old of ["club", "sand", "wald", "unbekannt"]) assert.equal(themeFromStored(old, true), "hell");
  assert.equal(themeFromStored(null, true), "dunkel");
  assert.equal(themeFromStored(null, false), "hell");
});

test("theme-init.js (blocking head script) maps stored values like themeFromStored", async () => {
  const { readFile } = await import("node:fs/promises");
  const { runInNewContext } = await import("node:vm");
  const source = await readFile(new URL("../theme-init.js", import.meta.url), "utf8");
  for (const stored of ["hell", "dunkel", "nacht", "night", "schiefer", "club", "sand", "wald", "x", null]) {
    for (const systemDark of [false, true]) {
      const root = { dataset: {} as Record<string, string> };
      runInNewContext(source, {
        localStorage: { getItem: () => stored },
        matchMedia: () => ({ matches: systemDark }),
        document: { documentElement: root, cookie: "" },
      });
      assert.equal(root.dataset.theme, themeFromStored(stored, systemDark), `${stored}/${systemDark}`);
    }
  }
  // The shared cookie wins over this app's localStorage.
  const root = { dataset: {} as Record<string, string> };
  runInNewContext(source, {
    localStorage: { getItem: () => "hell" },
    matchMedia: () => ({ matches: false }),
    document: { documentElement: root, cookie: "tcw_language=en; tcw-theme=dunkel" },
  });
  assert.equal(root.dataset.theme, "dunkel");
});

test("pref cookie: shared domain only on sterostxc.ch, Secure only on https", () => {
  const shared = cookieFor("tcw-theme", "dunkel", "helfer.sterostxc.ch", true);
  assert.match(shared, /^tcw-theme=dunkel; Path=\/; Max-Age=\d+; SameSite=Lax; Domain=sterostxc\.ch; Secure$/);
  assert.doesNotMatch(cookieFor("tcw-theme", "hell", "192.168.178.169", false), /Domain|Secure/);
  assert.doesNotMatch(cookieFor("tcw-theme", "hell", "notsterostxc.ch", true), /Domain/);
});
