import { useMemo } from "react";
import { formatTimeRange } from "@tcw/shared";
import { useI18n } from "@tcw/tournament-ui";

const day = (iso: string): Date => new Date(`${iso}T00:00:00Z`);

/** Dates, times, points and status in the chosen language. */
export function useFormat() {
  const { t, tp, language, locale } = useI18n();
  return useMemo(() => {
    const long = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
    // German keeps "Sa., 12.6."; the others name the month ("sam. 12 juin").
    const short = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: language === "de" ? "numeric" : "short", timeZone: "UTC" });
    const points = (n: number): string => n.toLocaleString(locale, { maximumFractionDigits: 1 });
    return {
      /** "Samstag, 12. Juni" from "2027-06-12" (a calendar date, no time zone shift). */
      dateText: (iso: string): string => long.format(day(iso)),
      shortDate: (iso: string): string => short.format(day(iso)),
      points,
      pointsLabel: (n: number): string => tp("points", n, { n: points(n) }),
      time: (from: string, to: string): string => formatTimeRange(from, to, language),
      status: (status: string): string => t(`status.${status}`),
    };
  }, [t, tp, language, locale]);
}

/** Server messages are German; the language files carry them under "server.<text>". Unknown ones stay as they are. */
export function useServerText(): (message: string) => string {
  const { t } = useI18n();
  return (message) => {
    const key = `server.${message}`;
    const text = t(key);
    return text === key ? message : text;
  };
}
