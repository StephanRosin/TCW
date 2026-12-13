import { PUBLIC_TRAINING_COURTS, TRAINING_GRID_SLOTS, type TrainingRow, type Language } from "@tcw/shared";

interface Lane {
  first: number;
  count: number;
  name: string | null;
}

interface GridRow {
  from: string;
  to: string;
  cells: (Lane & { rowSpan: number; end: string })[];
}

// Die API gruppiert nach Zeitfenster. Auch längere Buchungen auf einzelnen Plätzen
// müssen sich dieselbe Zeitachse wie die halbstündigen Buchungen daneben teilen.
function halfHours(rows: TrainingRow[]) {
  const bookings = rows.map(({ time, courts }) => {
    const [from = time, to = ""] = time.split(/[-–]/, 2).map((part) => part.trim());
    return { from, to, courts };
  });
  return TRAINING_GRID_SLOTS.flatMap(({ from, to }) => {
    const active = bookings.filter((slot) => slot.from <= from && slot.to >= to);
    if (!active.length) return [];
    const courts = PUBLIC_TRAINING_COURTS.map((_, i) => active.find((slot) => slot.courts[i])?.courts[i] ?? null);
    return [{ from, to, courts }];
  });
}

export function trainingGrid(rows: TrainingRow[]): GridRow[] {
  const grid: GridRow[] = [];
  for (const { from, to, courts } of halfHours(rows)) {
    const previous = grid.at(-1);
    const cells: GridRow["cells"] = [];
    // Zur vollen Stunde beginnt ein neuer Block, auch beim Freitagsdoppel.
    const above = from.endsWith(":30") && previous?.to === from ? previous.cells : [];
    for (const lane of lanes(courts)) {
      const same = above.find((cell) =>
        cell.first === lane.first && cell.count === lane.count && cell.name === lane.name);
      if (same) {
        same.rowSpan = 2;
        same.end = to;
      } else {
        cells.push({ ...lane, rowSpan: 1, end: to });
      }
    }
    grid.push({ from, to, cells });
  }
  return grid;
}

export function lanes(courts: TrainingRow["courts"]) {
  const groups: Lane[] = [];
  for (const [i, name] of courts.entries()) {
    const previous = groups.at(-1);
    if (previous && previous.name === name) previous.count++;
    else groups.push({ first: PUBLIC_TRAINING_COURTS[i]!, count: 1, name });
  }
  return groups;
}

const ACTIVE: Record<Language, string> = { de: "Akt", fr: "Act", en: "Act", it: "Att" };

export function shortName(name: string, language: Language, t: (key: string) => string): string {
  return name.replace(/\bDamen\b/g, t("gender.women").charAt(0))
    .replace(/\bHerren\b/g, t("gender.men").charAt(0))
    .replace(/\bAktiv\b/g, ACTIVE[language])
    .replace(/\b([123])\. Liga\b/g, "$1L")
    .replace(/\bNL[ABC]\b/g, (level) => t(`leagues.${level.toLowerCase()}`));
}
