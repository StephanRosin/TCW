import { z } from "zod";
import rackets from "./data/rackets.json";
import strings from "./data/strings.json";
import pros from "./data/pro-setups.json";
import sources from "./data/sources.json";
import { patterns, shapes } from "./model.js";
import de from "./de.json";
import en from "./en.json";
import fr from "./fr.json";
import it from "./it.json";
const url = z.url({ protocol: /^https$/ }),
  text = z.string().trim().min(1),
  n = z.number().positive(),
  optional = n.nullable();
const record = z.object({
  source: url,
  verifiedAt: z.iso.date(),
  confidence: z.enum(["manufacturer", "measured", "review", "estimated"]),
});
const list = <T extends z.ZodType>(schema: T, count: number) => z.array(schema).min(count);
export function validate() {
  list(
    record
      .extend({
        brand: text,
        model: text,
        unstrung: n,
        weight: optional,
        balance: optional,
        bareBalance: optional,
        sw: optional,
        tw: optional,
        ra: optional,
        head: n,
        length: n,
        pattern: z.enum(patterns),
        beam: text.nullable(),
        price: text.nullable(),
        lab: url.nullable(),
        altWeight: n.optional(),
        altSource: url.optional(),
      })
      .strict()
      .refine((r) => (r.sw === null || r.lab !== null) && (!r.altWeight || r.altSource)),
    40,
  ).parse(rackets);
  list(
    record
      .extend({
        name: text,
        kind: z.enum(["poly", "syn", "multi", "gut"]),
        shapeSource: url.optional(),
        shape: z
          .number()
          .refine((s) => shapes.includes(s))
          .nullable(),
        gauges: list(n, 1),
        priceSet: text.nullable(),
        priceReel: text.nullable(),
        test: record.extend({ code: text, diameter: n, stiffness: n, loss: n }).nullable(),
      })
      .strict(),
    60,
  ).parse(strings);
  z.object({ date: z.iso.date(), ATP: url, WTA: url }).strict().parse(pros.ranking);
  const players = list(
    record
      .extend({
        name: text,
        tour: z.enum(["ATP", "WTA"]),
        rank: z.number().int().min(1).max(20).nullable(),
        retail: text,
        frame: text.nullable(),
        mains: text.nullable(),
        crosses: text.nullable(),
        combination: z.tuple([text, text]).optional(),
        weight: optional,
        balance: optional,
        sw: optional,
        kg: z.tuple([optional, optional]),
        tensionReport: record
          .extend({
            mains: text,
            crosses: text.nullable(),
            kg: z.tuple([n, optional]),
          })
          .strict()
          .optional(),
        alternate: record.extend({ kg: z.array(n).max(2), strings: text.nullable() }).nullable(),
      })
      .strict(),
    40,
  ).parse(pros.players);
  if (new Set(players.map((p) => p.name)).size !== players.length) throw Error("Doppelter Spieler");
  for (const tour of ["ATP", "WTA"]) {
    const ranks = players.filter((p) => p.tour === tour && p.rank !== null).map((p) => p.rank);
    if (ranks.some((rank, i) => rank !== i + 1) || ranks.length !== 20)
      throw Error(tour + " Top 20 unvollständig oder falsch sortiert");
  }
  for (const player of players) {
    if ((player.crosses && !player.mains) || (player.combination && (player.mains || player.crosses)))
      throw Error("Unklare Saitenangabe bei " + player.name);
    const report = player.tensionReport;
    if (report && (player.kg[0] != null || (report.kg[1] != null && !report.crosses)))
      throw Error("Unklare Zuordnung der zweiten Bespannung bei " + player.name);
    if (player.kg[0] == null && player.kg[1] != null)
      throw Error("Fehlende Längsspannung bei " + player.name);
  }
  list(record.extend({ name: text }).strict(), 1).parse(sources);
  for (const lang of [de, en, fr, it]) {
    for (const key of Object.keys(de) as (keyof typeof de)[]) {
      if (key !== "practice") text.parse(lang[key]);
    }
    const situation = z.object({ problem: text, action: text, test: text, reason: text }).strict();
    for (const key of Object.keys(de.practice) as (keyof typeof de.practice)[]) {
      situation.parse(lang.practice[key]);
    }
    if (lang.types.split("/").length !== de.types.split("/").length) throw Error("types");
  }
  if (JSON.stringify(de).includes("ß")) throw Error("Schweizer Schreibweise");
}
