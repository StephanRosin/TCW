import rackets from "./data/rackets.json";
import strings from "./data/strings.json";

export type Racket = (typeof rackets)[number];
export type Cord = (typeof strings)[number];
export const kinds = ["poly", "multi", "gut", "syn", "aramid"];
export const shapes = [0, 4, 5, 6, 8, 10, -1];
export const patterns = ["16×19", "16×18", "16×20", "18×19", "18×20"];
export const frames = rackets.filter(
  (r): r is Racket & { weight: number; balance: number; sw: number } =>
    r.weight !== null && r.balance !== null && r.sw !== null,
);
export type Frame = (typeof frames)[number];
export const label = (r: Racket) => r.brand + " " + r.model;
export const pointsHL = (length: number, balance: number) => (length / 2 - balance) / 3.175;

export function customise(frame: Frame, grams: number[]) {
  const places = [0, 100, frame.length - 170, frame.length];
  let { weight, sw, tw } = frame;
  let moment = frame.balance * weight;
  places.forEach((mm, i) => {
    const added = grams[i] ?? 0;
    moment += mm * added;
    weight += added;
    sw += (added / 1000) * ((mm - 100) / 10) ** 2;
    if (i === 2 && tw !== null) tw += (added / 1000) * 12 ** 2;
  });
  return { balance: moment / weight, weight, sw, tw };
}

export const defaultProfile = { level: 1, swing: 1, priority: 0, volume: 3, arm: false, limit: false };
export function envelope(p: typeof defaultProfile) {
  const easy = p.limit || p.swing === 0;
  const soft = p.arm || p.priority === 3;
  const cap = easy ? 290 : 295 + 5 * p.level + 5 * p.swing;
  const swMax = (easy ? 315 : 315 + 5 * p.level + 5 * p.swing) - (p.volume >= 7 ? 4 : 0);
  const swMin = easy ? 270 : 280 + 5 * p.swing;
  const ra = soft ? 64 : 72;
  const min = easy ? 250 : 255 + 5 * p.level;
  const maxBalance = easy ? 338 : 345;
  const patternsByGoal = [["18×20", "18×19", "16×20", "16×19"], ["16×19", "16×18"], ["16×19", "16×18"], patterns];
  const allowed = patternsByGoal[p.priority] ?? patterns;
  const minHead = p.priority === 1 ? 100 : 95;
  const eligible = rackets.filter(
    (r) =>
      r.unstrung >= min &&
      r.unstrung <= cap &&
      r.head >= minHead &&
      allowed.includes(r.pattern) &&
      (r.sw === null || (r.sw >= swMin && r.sw <= swMax)) &&
      (r.ra === null || r.ra <= ra) &&
      (r.balance === null || (r.balance >= 310 && r.balance <= maxBalance)),
  );
  const missing = (r: Racket) => r.sw === null || r.ra === null || r.balance === null;
  return {
    min,
    cap,
    swMax,
    swMin,
    ra,
    maxBalance,
    minHead,
    allowed,
    matches: eligible.filter((r) => !missing(r)),
    partial: eligible.filter(missing),
  };
}

// Point-mass approximation for a single stroke, constant drag coefficient.
// Spin lift is intentionally illustrative, independent of string tension.
export function flight(degrees: number, kmh: number, rpm: number) {
  const angle = (degrees * Math.PI) / 180;
  let vx = (kmh / 3.6) * Math.cos(angle),
    vy = (kmh / 3.6) * Math.sin(angle);
  const dt = 0.01,
    factor = (0.5 * 1.2 * Math.PI * 0.033 ** 2) / 0.057;
  const path = [{ x: 0, y: 1 }];
  let x = 0,
    y = 1;
  for (let i = 0; y > 0 && i < 500; i++) {
    const speed = Math.hypot(vx, vy);
    const drag = factor * speed * 0.55,
      lift = factor * speed * rpm * 0.000075;
    const ax = -drag * vx + lift * vy,
      ay = -9.81 - drag * vy - lift * vx;
    vx += ax * dt;
    vy += ay * dt;
    const step = vy * dt < -y ? -y / vy : dt;
    x += vx * step;
    y += vy * step;
    path.push({ x, y });
    if (step < dt) break;
  }
  return { path, distance: x };
}

export function character(a: Cord, b: Cord) {
  const scores: Record<string, number[]> = {
    poly: [4, 4, 2, 4, 2],
    multi: [2, 3, 4, 2, 3],
    gut: [3, 3, 5, 3, 5],
    syn: [2, 3, 3, 3, 3],
  };
  return scores[a.kind]!.map((v, i) =>
    Math.min(5, (2 * v + scores[b.kind]![i]!) / 3 + (i === 0 && a.shape && b.shape === 0 ? 0.5 : 0)),
  );
}
export const defaults = {
  notch: true,
  head: 100,
  beam: 24,
  length: 686,
  part: 0,
  base: frames.findIndex((r) => r.model.startsWith("EZONE 100L")),
  grams: [0, 0, 0, 0],
  pattern: 0,
  tension: 23,
  sw1: 300,
  sw2: 335,
  main: 12,
  cross: 2,
  angleA: 8,
  angleB: 13,
  speed: 100,
  spin: 1800,
  shape: 6,
};
export type Setup = typeof defaults;
export type SceneProps = { scene: number; setup: Setup; change: (patch: Partial<Setup>) => void };

export function addWeight(grams: number[], index: number) {
  return grams.map((value, i) => (i === index ? Math.min(value + 2, 20) : value));
}
