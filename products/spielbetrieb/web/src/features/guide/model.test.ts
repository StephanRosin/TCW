import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { players } from "./data/pro-setups.json";
import { Pros } from "./Catalogue.js";
import { existsSync } from "node:fs";
import { traits, recommend, stringPlan, plans, forehands, tensionFor } from "./play.js";
import rackets from "./data/rackets.json";
import strings from "./data/strings.json";
import test from "node:test";
import assert from "node:assert/strict";
import { pointsHL } from "./model.js";
import { validate } from "./validate.js";
import { viewFromHash } from "../../app/navigation.js";
test("guide data and routes", () => {
  validate();
  assert.equal(viewFromHash("#guide/strings"), "guide");
  assert.equal(viewFromHash("#guide/tips"), "guide");
  assert.equal(viewFromHash("#guide/physics"), "guide");
  assert.equal(viewFromHash("#guide/no"), "start");
});
test("balance points use half the racket length and the sign distinguishes head light", () => {
  assert.ok(Math.abs(pointsHL(686, 343 - 3.175) - 1) < 1e-10);
  assert.ok(pointsHL(686, 350) < 0);
  assert.equal(pointsHL(686, 343), 0);
});
test("all variants are distinct and lab metrics are internally consistent", () => {
  for (const frame of rackets) {
    if (frame.weight == null || frame.balance == null || frame.sw == null) continue;
    assert.ok(frame.weight > frame.unstrung);
    assert.ok(frame.balance < frame.length);
    assert.ok(frame.sw > (frame.weight / 1000) * ((frame.balance - 100) / 10) ** 2);
  }
  assert.equal(new Set(rackets.map((r) => r.brand + " " + r.model)).size, rackets.length);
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
    const reference = player.tensionReport ?? player;
    assert.equal(card.includes(" kg"), reference.kg[0] != null);
    assert.ok(card.includes('data-tour="' + player.tour + '"'));
    assert.ok(card.includes(reference.source));
    if (player.tensionReport) {
      const report = card.split("rg-pro-report")[1]!;
      assert.ok(report.includes(player.tensionReport.mains));
      assert.ok(report.includes(player.tensionReport.crosses ?? "(längs)"));
      assert.ok(report.includes(player.tensionReport.kg.filter((v) => v != null).join(" / ") + " kg"));
    }
    const string = (name: string) => name.replace("Natural Gut", "Naturdarm");
    if (player.mains) assert.equal(card.split(string(player.mains)).length, 2);
    if (player.crosses) assert.ok(card.includes(string(player.crosses)));
    if (player.combination) assert.ok(card.includes(player.combination.join(" + ")));
    if (!player.mains && !player.combination) assert.ok(!card.includes("<small>Saiten</small>"));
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

test("court tips include six comparisons and no simulations in every language", async () => {
  const { Pages } = await import("./Pages.js");
  const { LanguageContext, copy } = await import("./copy.js");
  for (const lang of Object.keys(copy) as (keyof typeof copy)[]) {
    const html = renderToStaticMarkup(
      createElement(
        LanguageContext.Provider,
        { value: lang },
        createElement(Pages, { page: "tips", print: true }),
      ),
    );
    assert.equal(html.split('class="rg-case"').length, 7);
    assert.doesNotMatch(html, /rg-models|rg-drawing|rg-lab|3D/);
    assert.equal(html.split('class="rg-frame-pair"').length, 3);
    for (const model of ["Gravity MP 2025", "Gravity MP L 2025", "Pure Aero Team 2026", "Speed MP L 2026"]) {
      const frame = rackets.find((r) => r.model === model)!;
      assert.ok(frame.sw && frame.tw && frame.lab);
      assert.ok(html.includes(model));
      assert.ok(html.includes(frame.sw.toString()));
    }
    assert.ok(html.includes('href="/' + lang + '/guide/strings.html"'));
    assert.ok(html.includes('href="/' + lang + '/guide/rackets.html"'));
    assert.doesNotMatch(html, /<canvas|<input|<script/);
  }
});

test("court examples preserve the measured trade-offs and listed hybrid gauges", () => {
  const sample = (name: string) => rackets.find((r) => r.model === name)!;
  const mp = sample("Gravity MP 2025");
  const light = sample("Gravity MP L 2025");
  assert.ok(light.sw! < mp.sw! && Math.abs(light.tw! - mp.tw!) < 0.2);
  assert.equal(light.lab, mp.lab);
  const speed = sample("Speed MP L 2026");
  const aero = sample("Pure Aero Team 2026");
  assert.equal(speed.unstrung, 285);
  assert.equal(aero.unstrung, speed.unstrung);
  assert.ok(aero.tw! > speed.tw! && aero.sw! < speed.sw!);
  assert.equal(aero.lab, speed.lab);
  for (const [name, gauge] of [
    ["Solinco Hyper-G", 1.25],
    ["Solinco Hyper-G Round", 1.25],
    ["HEAD Velocity MLT", 1.3],
  ] as const)
    assert.ok(strings.find((s) => s.name === name)?.gauges.includes(gauge));
});

test("each tour covers ranks 1 through 20 with unranked examples kept separately", () => {
  for (const tour of ["ATP", "WTA"]) {
    const top = players.filter((p) => p.tour === tour && p.rank !== null);
    assert.deepEqual(
      top.map((p) => p.rank),
      Array.from({ length: 20 }, (_, i) => i + 1),
    );
  }
  const print = renderToStaticMarkup(createElement(Pros, { print: true }));
  assert.equal(print.split("<article ").length, players.length + 1);
  assert.doesNotMatch(print, /<button|null|undefined/);
  assert.ok(players.some((p) => p.name === "Adrian Mannarino" && !p.rank));
});
