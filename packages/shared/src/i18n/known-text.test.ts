import { test } from "node:test";
import assert from "node:assert/strict";
import { translateKnownText } from "./known-text.js";

const fr: Record<string, string> = {
  "teams.womenActive": "Dames actives",
  "teams.menActive": "Messieurs actifs",
  "leagues.first": "1ère ligue",
  "leagues.nlc": "LNC",
  "gender.women": "Dames",
  "gender.men": "Messieurs",
};
const translate = (key: string): string => fr[key] ?? key;

test("team names: category with gender first, then league and gender alone", () => {
  assert.equal(translateKnownText("Damen Aktiv 1. Liga", translate), "Dames actives 1ère ligue");
  assert.equal(translateKnownText("Herren Aktiv NLC", translate), "Messieurs actifs LNC");
  assert.equal(translateKnownText("Damen 30+ NLC", translate), "Dames 30+ LNC");
});
