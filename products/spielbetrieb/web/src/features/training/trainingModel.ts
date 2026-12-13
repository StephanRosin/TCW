import { PUBLIC_TRAINING_COURTS, type TrainingRow, type Language } from "@tcw/shared";

interface Block {
  from: string;
  to: string;
  courts: TrainingRow["courts"];
}

// Nur lückenlos identische Belegungen zusammenfassen. Schon ein Platzwechsel trennt zwei Blöcke.
export function blocks(rows: TrainingRow[]): Block[] {
  const result: Block[] = [];
  for (const { time, courts } of rows) {
    const [from = time, to = ""] = time.split(/[-–]/, 2).map((part) => part.trim());
    const last = result.at(-1);
    if (last && last.to === from && courts.length === last.courts.length && courts.every((name, i) => last.courts[i] === name)) {
      last.to = to;
    } else {
      result.push({ from, to, courts });
    }
  }
  return result;
}

export function lanes(courts: TrainingRow["courts"]) {
  const groups: { first: number; count: number; name: string | null }[] = [];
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
