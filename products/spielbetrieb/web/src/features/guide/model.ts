import rackets from "./data/rackets.json";
import strings from "./data/strings.json";

export type Racket = (typeof rackets)[number];
export type Cord = (typeof strings)[number];
export const kinds = ["poly", "multi", "gut", "syn", "aramid"];
export const shapes = [0, 4, 5, 6, 8, 10, -1];
export const patterns = ["16×19", "16×18", "16×20", "18×19", "18×20"];
export const label = (r: Racket) => r.brand + " " + r.model;
export const pointsHL = (length: number, balance: number) => (length / 2 - balance) / 3.175;
