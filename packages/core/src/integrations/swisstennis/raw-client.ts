/**
 * Gecachter HTTP-Zugriff auf Swisstennis (serverseitig, nie aus dem Browser).
 *
 * In-Memory-Cache mit TTL je URL. Schlägt ein Abruf fehl, werden – sofern
 * vorhanden – die zuletzt erfolgreich geladenen Daten zurückgegeben, damit die
 * UI nicht leer bleibt.
 */
import { parseSwisstennisXml } from "./xml.js";
import { requestSwisstennis, readResponseText, SwisstennisHttpError } from "./http.js";

const USER_AGENT = "TCW-Interclub/1.0";

interface CacheEntry {
  fetchedAt: number;
  payload: unknown;
}

export class SwisstennisClient {
  private readonly cache = new Map<string, CacheEntry>();

  /**
   * @param staleOnError Bei Fehlern die letzten guten Daten liefern (für Seitenaufrufe). Der Import
   *   schaltet das ab: Er hat den letzten guten Stand schon in der DB und darf Altdaten nie als Erfolg schreiben.
   */
  constructor(
    private readonly ttlMs: number,
    private readonly timeoutMs: number,
    private readonly staleOnError = true,
  ) {}

  /**
   * Lädt eine Swisstennis-Antwort (XML) und gibt sie als geparste Objektform
   * zurück. Bei Fehlern werden – sofern vorhanden – die zuletzt erfolgreich
   * geladenen Daten zurückgegeben.
   */
  async fetchData(url: string): Promise<unknown> {
    const cached = this.cache.get(url);
    const now = Date.now();
    if (cached && this.isFresh(url, now)) {
      return cached.payload;
    }
    try {
      const payload = await this.requestData(url);
      this.cache.set(url, { fetchedAt: now, payload });
      return payload;
    } catch (error) {
      if (cached && this.staleOnError) {
        return cached.payload;
      }
      throw error;
    }
  }

  /**
   * Wie `fetchData`, aber für die Kandidaten-URLs einer Saison (siehe
   * `urls.ts`): Der nächste Kandidat wird nur versucht, wenn der vorige nicht
   * existiert (HTTP 404). Andere Fehler brechen ab, damit nie die Daten einer
   * anderen Saison erscheinen. Ein frischer Cache-Treffer auf irgendeinem
   * Kandidaten gewinnt, sonst kostete jeder Aufruf in der Saison einen 404.
   */
  async fetchSeasonData(urls: readonly string[]): Promise<unknown> {
    return (await this.fetchSeason(urls)).payload;
  }

  /** Wie `fetchSeasonData`, nennt aber auch den Kandidaten, der geantwortet hat (die Saison-Adresse). */
  async fetchSeason(urls: readonly string[]): Promise<{ url: string; payload: unknown }> {
    const now = Date.now();
    const fresh = urls.find((url) => this.isFresh(url, now));
    if (fresh !== undefined) {
      return { url: fresh, payload: await this.fetchData(fresh) };
    }
    for (const [index, url] of urls.entries()) {
      try {
        return { url, payload: await this.fetchData(url) };
      } catch (error) {
        const isNotFound = error instanceof SwisstennisHttpError && error.status === 404;
        if (!isNotFound || index === urls.length - 1) {
          // Outage (5xx, timeout): stale data of any candidate beats an error. In season the cache
          // sits on a later candidate, which fetchData(url) for the first one never consults.
          const stale = urls.find((candidate) => this.cache.has(candidate));
          if (stale !== undefined && this.staleOnError) return { url: stale, payload: this.cache.get(stale)?.payload };
          throw error;
        }
      }
    }
    throw new Error("fetchSeasonData ohne URL aufgerufen.");
  }

  private isFresh(url: string, now: number): boolean {
    const cached = this.cache.get(url);
    return cached !== undefined && now - cached.fetchedAt < this.ttlMs;
  }

  private async requestData(url: string): Promise<unknown> {
    const response = await requestSwisstennis(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/xml, text/xml" },
      timeoutMs: this.timeoutMs,
    });
    return parseSwisstennisXml(await readResponseText(response));
  }

  /**
   * Wie `fetchData`, aber für die Turnier-API (JSON statt XML).
   *
   * Die Servlets unter `/advantage/` verlangen seit dem 19.08.2026 eine
   * angemeldete Session. Turnierdaten kommen deshalb von der API, die
   * mytennis.ch selbst benutzt – sie antwortet ohne Anmeldung, aber nur mit
   * `Origin` und `Referer` auf mytennis.ch.
   */
  async fetchTournamentData(url: string, { allowStale = true } = {}): Promise<unknown> {
    const cached = this.cache.get(url);
    const now = Date.now();
    if (cached && now - cached.fetchedAt < this.ttlMs) {
      return cached.payload;
    }
    try {
      const payload = await this.requestTournamentData(url);
      this.cache.set(url, { fetchedAt: now, payload });
      return payload;
    } catch (error) {
      if (cached && allowStale) {
        return cached.payload;
      }
      throw error;
    }
  }

  private async requestTournamentData(url: string): Promise<unknown> {
    const response = await requestSwisstennis(url, {
      headers: {
        Origin: "https://www.mytennis.ch",
        Referer: "https://www.mytennis.ch/",
        Accept: "application/json",
      },
      timeoutMs: this.timeoutMs,
    });
    // Ein Tableau-Abruf auf eine Gruppen-Konkurrenz antwortet mit 204 und
    // leerem Rumpf statt mit einem Fehler.
    const text = await readResponseText(response);
    return text.trim() === "" ? null : JSON.parse(text);
  }
}
