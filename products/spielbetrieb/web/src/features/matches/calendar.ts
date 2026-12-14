import type { InterclubCalendar, InterclubDate, InterclubPhase, MatchesResponse, PublicTeam } from "@tcw/shared";

export function showCalendarFirst(data: MatchesResponse): boolean {
  return !!data.calendar && (!data.matches.length || data.calendar.year > Number(data.year));
}

/** Die Startseite zeigt nur die gemeinsamen Gruppenrunden der beiden TCW-Spielpläne. */
export function upcomingRounds(calendar: InterclubCalendar, today: string): InterclubDate[] {
  const groupDates = (league: string) => calendar.leagues.find((item) => item.league === league)
    ?.phases.find((phase) => phase.name === "groups")?.dates ?? [];
  const lower = groupDates("lower");
  return groupDates("standard").filter((date) => (date.end ?? date.date) >= today &&
    lower.some((other) => date.number === other.number && date.date === other.date && date.end === other.end));
}

export function formatRoundDate(entry: InterclubDate, locale: string): string {
  const format = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", timeZone: "UTC" });
  const start = new Date(entry.date);
  return entry.end ? format.formatRange(start, new Date(entry.end)) : format.format(start);
}

type Team = Pick<PublicTeam, "gender" | "liga" | "category">;

/** Swiss Tennis 2027: Die Ligen der TCW-Teams teilen sich auf zwei Raster auf. */
function teamLeague({ gender, category, liga }: Team): string | undefined {
  if (gender === "Herren" && ["65+", "70+", "75+"].includes(category)) return undefined;
  if (liga === "3. Liga") return "lower";
  if (liga === "2. Liga" && (gender === "Damen" ? category === "Aktiv" : category === "60+")) return "lower";
  if (["NLC", "1. Liga", "2. Liga"].includes(liga)) return "standard";
  return undefined;
}

function secondRelegation({ gender, category, liga }: Team): boolean {
  return gender === "Herren" && (
    (liga === "2. Liga" && ["Aktiv", "35+", "45+"].includes(category)) ||
    (liga === "1. Liga" && category === "55+")
  );
}

export function teamPhases(calendar: InterclubCalendar, team: Team): InterclubPhase[] | undefined {
  const league = teamLeague(team);
  const group = calendar.leagues.find((item) => item.league === league);
  if (!group || league !== "standard") return group?.phases;
  // Ersatzdaten sind eine eigene Reihenfolge, keine 1:1-Zuordnung zu den Runden.
  return group.phases.map((phase) => {
    if (phase.name !== "playoffs") return phase;
    const dates = phase.dates
      .filter((entry) => entry.note !== "nlc" || (team.liga === "NLC" && team.category === "Aktiv"))
      .map((entry) => entry.note === "second"
        ? { ...entry, note: secondRelegation(team) ? "secondBoth" : "secondUp" }
        : entry);
    return { ...phase, dates };
  });
}
