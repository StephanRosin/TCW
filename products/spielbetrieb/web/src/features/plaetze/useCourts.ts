/**
 * Platzbelegung für Startseite und Plätze-Seite: lädt beim Einhängen, zu jeder vollen Stunde (damit auch am
 * Zürcher Tageswechsel; Zürich liegt eine volle Stunde neben UTC) und wenn ein Tab nach über fünf Minuten wieder
 * sichtbar wird. Scheitert ein Nachladen, bleibt der letzte gültige Stand stehen und `staleSince` nennt seine Zeit.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ResourceState } from "../../api/useResource.js";
import type { CourtsResponse } from "@tcw/shared";
import { publicApi } from "../../api/client.js";

const HOUR_MS = 3_600_000;
const STALE_AFTER_MS = 5 * 60_000;

/** Bis zur nächsten vollen Stunde, mit einer Sekunde Luft, damit der Server die neue Stunde schon kennt. */
export const msToNextHour = (now: number): number => HOUR_MS - (now % HOUR_MS) + 1_000;

export function useCourts(at?: string): { state: ResourceState<CourtsResponse>; staleSince: Date | null } {
  const [state, setState] = useState<ResourceState<CourtsResponse>>({ status: "loading" });
  const [staleSince, setStaleSince] = useState<Date | null>(null);
  const loadedAt = useRef(0);
  const latest = useRef(0);
  // An answer that arrives after unmounting or after a newer request changes nothing.
  const forgetPending = useCallback(() => { latest.current++; }, []);

  const load = useCallback(() => {
    const run = ++latest.current;
    publicApi.courts(at).then(
      (data) => {
        if (run !== latest.current) return;
        loadedAt.current = Date.now();
        setState({ status: "ready", data });
        setStaleSince(null);
      },
      (error: unknown) => {
        if (run !== latest.current) return;
        // Mit Daten: den letzten Stand behalten und kennzeichnen; ohne: Fehler wie bisher.
        setState((prev) => (prev.status === "ready" ? prev : { status: "error", error: error instanceof Error ? error : new Error(String(error)) }));
        if (loadedAt.current > 0) setStaleSince(new Date(loadedAt.current));
      },
    );
  }, [at]);

  useEffect(() => {
    load();
    let timer: ReturnType<typeof setTimeout>;
    const hourly = (): void => {
      timer = setTimeout(() => { load(); hourly(); }, msToNextHour(Date.now()));
    };
    hourly();
    const onVisible = (): void => {
      if (document.visibilityState === "visible" && Date.now() - loadedAt.current > STALE_AFTER_MS) load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      forgetPending();
    };
  }, [load, forgetPending]);

  return { state, staleSince };
}

/** "14:05" in the visitor's language, Zurich time: when the shown occupancy was last loaded. */
export const clockTime = (date: Date, locale: string): string =>
  date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", timeZone: "Europe/Zurich" });
