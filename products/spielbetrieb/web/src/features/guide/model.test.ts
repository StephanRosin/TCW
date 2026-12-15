import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import players from "./data/pro-setups.json";
import { Pros } from "./Catalogue.js";
import { existsSync } from "node:fs";
import { traits, recommend, stringPlan, plans, forehands, tensionFor } from "./play.js";
import rackets from "./data/rackets.json";
import strings from "./data/strings.json";
import test from "node:test";
import assert from "node:assert/strict";
import { customise, flight, frames, pointsHL } from "./model.js";
import { validate } from "./validate.js";
import { viewFromHash } from "../../app/navigation.js";
test("guide data and routes", () => {
  validate();
  assert.equal(viewFromHash("#guide/strings"), "guide");
  assert.equal(viewFromHash("#guide/no"), "start");
});
test("point masses use the 10 cm reference and split side mass", () => {
  const f = frames[0]!;
  assert.equal(customise(f, [0, 10, 0, 0]).sw, f.sw);
  assert.equal(customise(f, [5, 0, 0, 0]).sw, f.sw + 0.5);
  const side = customise(f, [0, 0, 10, 0]);
  assert.ok(Math.abs(side.tw! - f.tw! - 1.44) < 1e-8);
  assert.ok(side.sw < customise(f, [0, 0, 0, 10]).sw);
  assert.equal(pointsHL(686, 343), 0);
});
test("topspin brings the model ball down sooner", () => {
  assert.ok(flight(10, 100, 0).distance > flight(10, 100, 2500).distance);
  assert.ok(Math.abs(flight(7, 95, 1800).path.at(-1)!.y) < 1e-8);
});
test("all variants are distinct and lab metrics are internally consistent", () => {
  for (const frame of frames) {
    assert.ok(frame.weight > frame.unstrung);
    assert.ok(frame.balance < frame.length);
    assert.ok(frame.sw > (frame.weight / 1000) * ((frame.balance - 100) / 10) ** 2);
  }
  assert.equal(new Set(frames.map((r) => r.brand + " " + r.model)).size, frames.length);
});
test("each stock frame has its illustration, category and mass band", () => {
  for (const r of rackets) {
    const tr = traits(r);
    assert.ok(existsSync(new URL("../../../public" + tr.picture, import.meta.url)), tr.picture);
    assert.ok(tr.categories.length > 0);
  }
});
test("fast experienced players can explicitly seek light models", () => {
  const profile = {
    mass: 5,
    arm: 0,
    level: 3,
    style: 0,
    forehand: "heavy" as const,
    strength: 1,
    goal: 2,
    load: 0,
  };
  const result = recommend(profile);
  assert.ok(result.top.some((r) => r.model.startsWith("VCORE 100L")));
  assert.ok(result.top.every((r) => r.unstrung <= 300));
  assert.ok(recommend({ ...profile, strength: 3 }).min > result.min);
  assert.ok(recommend({ ...profile, arm: 1 }).top.every((r) => r.ra !== null && r.ra <= 65));
});
test("string advice accounts for wear, comfort and tension", () => {
  for (const { strings: names } of plans)
    for (const name of names)
      assert.ok(
        strings.some((c) => c.name === name),
        name,
      );
  const p = { arm: 0, goal: 2, forehand: "heavy" as const, wear: 1, feel: 3 };
  assert.equal(stringPlan(p).plan, 2);
  assert.equal(stringPlan({ ...p, wear: 0 }).plan, 3);
  assert.deepEqual(stringPlan({ ...p, arm: 1 }), { plan: 0, adjustment: 0 });
});
test("weight reference and arm sensitivity are independent of hours", () => {
  const profile = {
    mass: 1,
    arm: 0,
    level: 3,
    style: 1,
    forehand: "moderate" as const,
    strength: 2,
    goal: 0,
    load: 1,
  };
  const ok = recommend(profile);
  assert.ok(ok.min <= 285 && ok.max >= 285);
  assert.ok(!ok.soft);
  assert.ok(recommend({ ...profile, arm: 1 }).soft);
  assert.ok(recommend({ ...profile, mass: 4, strength: 0 }).max < 310);
  assert.ok(recommend({ ...profile, mass: 5, strength: 4, forehand: "varied" }).top.length);
});
test("all languages have one explanation for each choice", async () => {
  const { copy } = await import("./copy.js");
  for (const t of Object.values(copy)) {
    assert.equal(t.aForehand.split(";").length, forehands.length);
    assert.equal(t.forehandTest.split(";").length, forehands.length);
    for (const content of [t.planTitles, t.planText, t.hybridText])
      assert.equal(content.split(";").length, plans.length);
    for (const [answers, hints] of [
      [t.aString, t.hString],
      [t.aLevel, t.hLevel],
      [t.aStyle, t.hStyle],
      [t.aForehand, t.hForehand],
      [t.aGoal, t.hGoal],
      [t.aStrength, t.hStrength],
    ] as const) {
      assert.equal(answers.split(";").length, hints.split(";").length);
    }
  }
});

test("pro cards show one reference and omit missing tensions", () => {
  const html = renderToStaticMarkup(createElement(Pros));
  const cards = html.split("<article ").slice(1);
  assert.equal(cards.length, players.length);
  players.forEach((player, index) => {
    const card = cards[index]!;
    assert.equal(card.split("<a ").length, 2);
    assert.equal(card.includes(" kg"), player.kg[0] != null);
    assert.equal(card.split(player.mains).length, 2);
    assert.ok(card.includes(player.crosses));
  });
});

test("forehand spin changes model ranking without changing the weight envelope", () => {
  const player = {
    mass: 5,
    arm: 0,
    level: 2,
    style: 4,
    strength: 2,
    goal: 4,
    load: 0,
  };
  const flat = recommend({ ...player, forehand: "flat" });
  const heavy = recommend({ ...player, forehand: "heavy" });
  assert.deepEqual([flat.min, flat.max, flat.maxSw], [heavy.min, heavy.max, heavy.maxSw]);
  assert.ok(traits(flat.top[0]!).categories.includes(0));
  assert.equal(traits(heavy.top[0]!).primary, 2);
  assert.notEqual(flat.top[0], heavy.top[0]);
});

test("tensions include the depth correction once and keep hybrid tensions independent", () => {
  const profile = {
    goal: 0,
    forehand: "heavy" as const,
    arm: 0,
    feel: 3,
    wear: 1,
  };
  assert.equal(stringPlan(profile).plan, 6);
  assert.equal(stringPlan({ ...profile, forehand: "flat" }).plan, 1);
  assert.equal(stringPlan({ ...profile, arm: 1 }).plan, 0);
  assert.equal(tensionFor(stringPlan(profile)).full, 22);
  const short = stringPlan({ ...profile, goal: 1, feel: 1 });
  assert.deepEqual(tensionFor(short), { full: 23, mains: 23, crosses: 21 });
  assert.deepEqual(tensionFor(short, 22.5), {
    full: 21.5,
    mains: 23,
    crosses: 21,
  });
  assert.equal(tensionFor(stringPlan({ ...profile, feel: 0 })).full, 23);
});

test("court tips offer six tests, local links and optional models without scripts", async () => {
  const { Pages } = await import("./Pages.js");
  const { LanguageContext, copy } = await import("./copy.js");
  for (const lang of Object.keys(copy) as (keyof typeof copy)[]) {
    const html = renderToStaticMarkup(
      createElement(LanguageContext.Provider, { value: lang }, createElement(Pages, { page: "physics", print: true })),
    );
    assert.equal(html.split('class="rg-case"').length, 7);
    assert.equal(html.split('class="rg-drawing"').length, 8);
    assert.ok(html.includes('<details class="rg-models">'));
    assert.ok(html.includes('href="/' + lang + '/guide/strings.html"'));
    assert.ok(html.includes('href="/' + lang + '/guide/rackets.html"'));
    assert.doesNotMatch(html, /<canvas|<input|<script/);
  }
});
