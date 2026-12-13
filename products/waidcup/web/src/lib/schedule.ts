/** „Weiss Xenia (R5)" → { label: "Weiss Xenia", ranking: "R5" }. */
export function splitRanking(name: string): { label: string; ranking: string } {
  const m = /^(.*?)\(([^()]*)\)$/.exec(name.trim());
  return m ? { label: m[1]!.trim(), ranking: m[2]!.trim() } : { label: name.trim(), ranking: "" };
}

/** Ein Spieler als „(R5) Nachname Vorname" (fürs mehrzeilige Anzeige-Layout). */
export function playerLine(name: string): string {
  const { label, ranking } = splitRanking(name);
  return ranking !== "" ? `(${ranking}) ${label}` : label;
}

export function courtNumber(court: string): number {
  return Number(/\d+/.exec(court)?.[0] ?? 0);
}

/** ISO-Datum → „Freitag, 3. Juli 2026" (Locale des Nutzers). */
export function formatDate(iso: string | undefined, language: string): string {
  const p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!p) return "";
  return new Date(Number(p[1]), Number(p[2]) - 1, Number(p[3])).toLocaleDateString(language, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

const zurich = new Intl.DateTimeFormat("de-CH", {
  timeZone: "Europe/Zurich", hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});

/** Kioskuhr und Spielplan folgen unabhängig vom Gerät der Ortszeit des Turniers. */
export function tournamentClock(now: Date): { day: string; time: string } {
  const parts = Object.fromEntries(zurich.formatToParts(now).map(({ type, value }) => [type, value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

/**
 * Die zeitlich gerade „laufende" Zeit-Band-Zeile: die letzte Startzeit <= jetzt –
 * aber nur, wenn der angezeigte Tag wirklich heute ist. Sonst null (kein Ball).
 */
export function currentBandTime(times: string[], dayIso: string | undefined, now: Date): string | null {
  const clock = tournamentClock(now);
  if (dayIso !== clock.day) return null;
  let current: string | null = null;
  for (const time of times) {
    if (time <= clock.time) current = time;
    else break;
  }
  return current;
}
