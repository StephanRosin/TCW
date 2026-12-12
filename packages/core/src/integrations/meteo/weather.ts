/**
 * Weather now at the club for the start page, from our own meteo-hub (TrueNAS, MeteoSwiss behind it).
 * Fetched server-side with a timeout and cached briefly; on any failure there is no weather line,
 * never an old value.
 */
import type { CurrentWeather, WeatherKind } from "@tcw/shared";

const CACHE_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 3000;

// shortcut: MeteoSwiss symbol numbers grouped coarsely by hand (101+ = night variant of n-100);
// an unknown number shows the temperature without words. Extend the list if MeteoSwiss adds symbols.
const KINDS: Array<[WeatherKind, number[]]> = [
  ["sun", [1]],
  ["partly", [2, 3, 26]],
  ["cloudy", [4, 5, 35]],
  ["fog", [27, 28]],
  ["rain", [6, 9, 14, 17, 20, 29, 32, 33]],
  ["snow", [7, 8, 10, 11, 15, 16, 18, 19, 21, 22, 30, 31, 34]],
  ["thunder", [12, 13, 23, 24, 25, 36, 37, 38, 39, 40, 41, 42]],
];

export function weatherKind(icon: number): WeatherKind | null {
  const night = icon > 100;
  const base = night ? icon - 100 : icon;
  const kind = KINDS.find(([, numbers]) => numbers.includes(base))?.[0] ?? null;
  return night && kind === "sun" ? "clear" : kind;
}

/** The meteo-hub answer as the page shows it; null when it is stale or incomplete. */
export function currentWeatherFrom(body: unknown): CurrentWeather | null {
  const data = body as { stale?: unknown; current?: { temperature?: unknown; icon?: unknown } } | null;
  if (!data || data.stale !== false) return null;
  const temperature = data.current?.temperature;
  const icon = data.current?.icon;
  if (typeof temperature !== "number" || !Number.isFinite(temperature)) return null;
  const kind = typeof icon === "number" ? weatherKind(icon) : null;
  if (kind === null) console.warn(`meteo-hub: unknown weather symbol ${String(icon)}, showing the temperature only`);
  return { temperature: Math.round(temperature), kind };
}

export class WeatherService {
  private cached: { at: number; weather: CurrentWeather | null } | null = null;

  /** baseUrl empty = switched off (tests, machines without the meteo-hub). */
  constructor(
    private readonly baseUrl: string,
    private readonly plz: number,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async current(): Promise<CurrentWeather | null> {
    if (this.baseUrl === "") return null;
    if (this.cached && Date.now() - this.cached.at < CACHE_MS) return this.cached.weather;
    let weather: CurrentWeather | null = null;
    try {
      const response = await this.fetchFn(`${this.baseUrl}/forecast?plz=${this.plz}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      weather = currentWeatherFrom(await response.json());
      if (!weather) console.warn("meteo-hub: no current weather (stale or incomplete)");
    } catch (error) {
      console.warn(`meteo-hub not reachable: ${(error as Error).message}`);
    }
    // Failures are cached too, so a dead meteo-hub costs one timeout per 10 minutes, not one per visitor.
    this.cached = { at: Date.now(), weather };
    return weather;
  }
}
