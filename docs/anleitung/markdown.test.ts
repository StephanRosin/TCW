import { test } from "node:test";
import assert from "node:assert/strict";
import { markdownToHtml } from "./markdown.js";

test("markdownToHtml: headings, steps with an image, bullets, escaping", () => {
  const html = markdownToHtml(
    [
      "# Eintragen",
      "Kurz <b>erklärt</b>.",
      "",
      "1. Tippe auf **Events**.",
      "   ![Liste](bilder/a.png)",
      "2. Fertig.",
      "",
      "- eins",
      "- zwei",
    ].join("\n"),
  );
  assert.equal(
    html,
    [
      "<h1>Eintragen</h1>",
      "<p>Kurz &lt;b&gt;erklärt&lt;/b&gt;.</p>",
      '<ol><li><div class="step__text">Tippe auf <strong>Events</strong>.</div><figure><img src="bilder/a.png" alt="Liste"></figure></li><li><div class="step__text">Fertig.</div></li></ol>',
      '<ul><li><div class="step__text">eins</div></li><li><div class="step__text">zwei</div></li></ul>',
    ].join("\n"),
  );
});
