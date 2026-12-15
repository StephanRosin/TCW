import rackets from "./data/rackets.json";
import type { Racket, Cord } from "./model.js";
const families = {
  EZONE: ["ezone", 1],
  VCORE: ["vcore", 2],
  Percept: ["percept", 0],
  Boom: ["boom", 1],
  Gravity: ["gravity", 0],
  Radical: ["radical", 4],
  Extreme: ["extreme", 2],
  Speed: ["speed", 4],
  "Pure Aero": ["pureAero", 2],
  "Pure Drive": ["pureDrive", 1],
  "Pure Strike": ["pureStrike", 0],
  Blade: ["blade", 0],
  Clash: ["clash", 3],
} as const;
export function traits(r: Racket) {
  const family = (Object.keys(families) as (keyof typeof families)[]).find((name) =>
    r.model.startsWith(name),
  );
  if (!family) throw Error("Unbekannte Serie: " + r.model);
  const [copyKey, base] = families[family];
  const extra = r.length > 690;
  const framed =
    family.toLowerCase().replace(" ", "-") +
    "-" +
    r.head +
    "-" +
    r.pattern.replace("×", "x") +
    (extra ? "-plus" : "");
  const primary = r.pattern === "18×20" || r.model.includes("Speed Tour") ? 0 : base;
  const categories = new Set<number>([primary]);
  if (r.head <= 98 || r.pattern === "16×20") categories.add(0);
  if (r.ra !== null && r.ra <= 62) categories.add(3);
  if (r.head >= 104) categories.add(1);
  if (r.head >= 99 && r.head <= 102 && r.pattern === "16×19" && r.unstrung <= 305) categories.add(4);
  return {
    copyKey,
    primary,
    categories: [...categories],
    picture: "/guide/frames/" + framed + ".webp",
    effort: extra ? 3 : r.unstrung < 290 ? 0 : r.unstrung >= 310 ? 2 : 1,
    band: [280, 290, 300, 310].filter((cut) => r.unstrung >= cut).length,
  };
}

export const forehands = ["flat", "moderate", "heavy", "varied", "unsure"] as const;
type Forehand = (typeof forehands)[number];

export type Player = {
  mass: number;
  arm: number;
  level: number;
  style: number;
  forehand: Forehand;
  strength: number;
  goal: number;
  load: number;
};
// Editorial demo windows. The player's experience with mass matters more than ranking.
export function recommend(p: Player) {
  const soft = p.arm === 1 || p.goal === 3;
  const current = [270, 285, 295, 305, 315][p.mass];
  const goalMass =
    current === undefined
      ? [275, 285, 300, 310, 290][p.strength]! -
        (p.level === 0 ? 5 : 0) -
        (p.load === 1 || p.style === 3 ? 5 : 0)
      : current + [-20, -10, 0, 10, 0][p.strength]!;
  const target = Math.min(315, Math.max(270, goalMass));
  const min = target - 10;
  const max =
    current !== undefined && p.strength <= 1
      ? Math.max(270, Math.min(target + 10, current - 5))
      : target + 10;
  const maxSw = Math.min(340, target + 36) - (p.load === 1 ? 3 : 0);
  // Flat drives favour control, heavy topspin favours spin. Other answers leave the ranking open.
  const preferred = p.forehand === "flat" ? 0 : p.forehand === "heavy" ? 2 : undefined;
  const score = (r: Racket) => {
    const tr = traits(r);
    const goalScore = tr.primary === p.goal ? 10 : tr.categories.includes(p.goal) ? 6 : 0;
    const spinScore =
      preferred === undefined ? 0 : tr.primary === preferred ? 6 : tr.categories.includes(preferred) ? 3 : 0;
    const styleScore = tr.categories.includes([4, 1, 0, 4, 4][p.style]!) ? 2 : 0;
    const headScore = p.level === 0 ? (r.head >= 100 ? 4 : -5) : p.level >= 2 && r.head <= 100 ? 2 : 0;
    const fastNet = p.style === 3 && r.sw !== null && r.sw <= 318 ? 4 : 0;
    const comfort = soft && r.ra !== null && r.ra <= 62 ? 6 : 0;
    return (
      goalScore +
      spinScore +
      styleScore +
      headScore +
      fastNet +
      comfort -
      Math.abs(r.unstrung - target) * 0.65
    );
  };
  const inRange = rackets.filter(
    (r) =>
      r.unstrung >= min &&
      r.unstrung <= max &&
      (r.sw === null || r.sw <= maxSw) &&
      (!soft || r.ra === null || r.ra <= 65),
  );
  const ranked = inRange.filter((r) => r.sw !== null && r.ra !== null).sort((a, b) => score(b) - score(a));
  const unique = new Map<string, Racket>();
  for (const r of ranked) {
    const key = traits(r).copyKey;
    if (!unique.has(key)) unique.set(key, r);
  }
  return {
    min,
    max,
    maxSw,
    soft,
    top: [...unique.values()].slice(0, 3),
    partial: inRange.filter((r) => r.sw === null || r.ra === null),
  };
}

export function stringGroup(c: Cord) {
  if (c.kind === "gut") return 0;
  if (c.kind === "multi") return 1;
  if (c.kind === "syn") return 2;
  if (c.name === "Yonex Poly Tour Strike" || c.name === "Luxilon 4G" || c.name === "Kirschbaum Max Power")
    return 7;
  if (c.shape && c.shape > 0) return 3;
  if (/Soft|Air|Element|Polystar/.test(c.name)) return 4;
  if (c.shape === 0) return 5;
  return 6;
}

export type StringProfile = {
  arm: number;
  goal: number;
  forehand: Forehand;
  wear: number;
  feel: number;
};
export function stringPlan({ goal, forehand, wear, feel, arm }: StringProfile) {
  const gentle = arm === 1 || goal === 3;
  // 0 multi, 1 control, 2 spin, 3 balanced, 4 durable, 5 gut, 6 topspin control.
  let plan = [1, 5, 2, 0, 4][goal] ?? 3;
  if (forehand === "heavy" && goal === 0) plan = 6;
  if (wear === 0 || wear === 3) plan = goal === 1 ? 5 : 3;
  if (gentle) plan = 0;
  return {
    plan,
    adjustment: feel === 1 ? -1 : gentle ? 0 : feel === 0 ? 1 : 0,
  };
}

// Editorial test values in kg, independent of the tension previously used on a different string.
// Both tuples list the full bed, hybrid mains and hybrid crosses, in that order.
export const plans = [
  {
    strings: ["HEAD Velocity MLT", "Babolat Touch VS", "HEAD Velocity MLT"],
    kg: [23, 23, 23],
  },
  {
    strings: ["HEAD Hawk Touch", "HEAD Hawk Touch", "Babolat Touch VS"],
    kg: [22, 22, 23],
  },
  {
    strings: ["Solinco Hyper-G", "Solinco Hyper-G", "ReString Sync"],
    kg: [22, 22, 22],
  },
  {
    strings: ["Prince SYNTHETIC GUT DF", "Wilson NXT", "Prince SYNTHETIC GUT DF"],
    kg: [23, 23, 23],
  },
  {
    strings: ["Babolat RPM Blast", "Babolat RPM Blast", "Solinco Hyper-G Round"],
    kg: [22, 22, 22],
  },
  {
    strings: ["Babolat Touch VS", "Babolat Touch VS", "Yonex POLYTOUR PRO"],
    kg: [24, 24, 22],
  },
  {
    strings: ["HEAD Lynx Tour", "HEAD Lynx Tour", "ReString Sync"],
    kg: [22, 22, 22],
  },
] as const;

export function tensionFor({ plan, adjustment }: ReturnType<typeof stringPlan>, previous?: number) {
  const [full, mains, crosses] = plans[plan]!.kg;
  return {
    full: (previous ?? full) + adjustment,
    mains: mains + adjustment,
    crosses: crosses + adjustment,
  };
}

export function variant(r: Racket) {
  if (r.length > 690) return 2;
  if (r.pattern === "18×20") return 3;
  if (r.pattern !== "16×19") return 4;
  if (r.head >= 104) return 1;
  if (r.unstrung >= 310) return 6;
  if (r.head <= 98) return 0;
  return r.unstrung < 290 ? 5 : 7;
}

const examples = [
  ["Solinco Hyper-G Round"],
  ["Solinco Hyper-G", "Solinco Hyper-G Soft"],
  ["HEAD Lynx Tour"],
  ["HEAD Hawk Touch", "HEAD Lynx"],
  ["HEAD Velocity MLT"],
  ["ReString Zero", "ReString Sync"],
  ["Yonex Poly Tour Rev"],
  ["Luxilon 4G"],
  ["Kirschbaum Max Power", "Tecnifibre Razor Code"],
  ["Yonex Poly Tour Fire"],
  ["Yonex Poly Tour Strike"],
  ["Tecnifibre X-One Biphase", "Babolat Xcel"],
  ["Luxilon ALU Power Rough", "Kirschbaum Pro Line Rough"],
  ["Yonex POLYTOUR PRO"],
  ["Luxilon Element", "Yonex Poly Tour Air", "Tecnifibre Razor Soft", "Babolat RPM Team"],
];
export const stringExample = (c: Cord) => examples.findIndex((group) => group.includes(c.name));
