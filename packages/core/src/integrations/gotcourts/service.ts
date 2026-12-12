/**
 * Dienst für die Platzbelegung: holt die GotCourts-Tagesliste (mit kurzem
 * Cache je Datum) und formt daraus die Anzeige-Blöcke. Fehler oder fehlende
 * Konfiguration ergeben `available: false` statt eines harten Fehlers, damit
 * die öffentliche Seite robust bleibt.
 */
import type { CourtsResponse } from "@tcw/shared";
import {
  fetchReservationList,
  type GotCourtsCredentials,
  type GotCourtsReservationList,
} from "./client.js";
import { buildCourtBlocks, buildCourtDay } from "./occupancy.js";

const DATE_PATTERN = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}))?/;
// Daten werden stündlich (um :59) aktiv erneuert; der TTL deckt die Stunde dazwischen
// ab, sodass On-Demand-Abrufe keine zusätzlichen Logins auslösen.
const CACHE_TTL_MS = 65 * 60 * 1000;
const MAX_OFFSET_DAYS = 14;

interface CacheEntry {
  fetchedAt: number;
  list: GotCourtsReservationList;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function localDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** Zielzeitpunkt: optionaler ISO-Wert (für Tests) oder jetzt. Datum auf ±14 Tage begrenzt. */
function resolveTarget(atIso: string | undefined): { date: string; nowSec: number } {
  const now = new Date();
  const match = atIso?.match(DATE_PATTERN);
  if (!match) {
    return { date: localDate(now), nowSec: now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds() };
  }
  const requested = new Date(`${match[1]}T00:00:00`);
  const diffDays = Math.abs((requested.getTime() - new Date(localDate(now) + "T00:00:00").getTime()) / 86_400_000);
  const date = diffDays <= MAX_OFFSET_DAYS ? match[1]! : localDate(now);
  const nowSec =
    match[2] !== undefined
      ? Number(match[2]) * 3600 + Number(match[3]) * 60
      : now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  return { date, nowSec };
}

export class GotCourtsService {
  private readonly cache = new Map<string, CacheEntry>();

  constructor(private readonly credentials: GotCourtsCredentials | null) {}

  private async listForDate(date: string): Promise<GotCourtsReservationList> {
    const cached = this.cache.get(date);
    const now = Date.now();
    if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
      return cached.list;
    }
    const list = await fetchReservationList(this.credentials!, date);
    // Abgelaufene Tage entfernen, sonst waechst der Cache mit jedem Kalendertag.
    for (const [key, entry] of this.cache) {
      if (now - entry.fetchedAt >= CACHE_TTL_MS) this.cache.delete(key);
    }
    this.cache.set(date, { fetchedAt: now, list });
    return list;
  }

  /** Ob GotCourts überhaupt konfiguriert ist (für den stündlichen Refresh). */
  get configured(): boolean {
    return this.credentials !== null;
  }

  /** Erneuert die heutige Tagesliste aktiv (vom stündlichen :59-Job genutzt). */
  async refreshToday(): Promise<void> {
    if (!this.credentials) return;
    const date = localDate(new Date());
    const list = await fetchReservationList(this.credentials, date);
    this.cache.set(date, { fetchedAt: Date.now(), list });
  }

  /** Liefert die Belegungs-Blöcke; `atIso` überschreibt den Zeitpunkt (Tests). */
  async getOccupancy(atIso?: string): Promise<CourtsResponse> {
    const { date, nowSec } = resolveTarget(atIso);
    if (!this.credentials) {
      return { date, available: false, blocks: [], courts: [], hours: [] };
    }
    try {
      const list = await this.listForDate(date);
      return { date, available: true, blocks: buildCourtBlocks(list, nowSec), ...buildCourtDay(list) };
    } catch (error) {
      console.warn(`GotCourts: Belegung für ${date} nicht abrufbar: ${(error as Error).message}`);
      return { date, available: false, blocks: [], courts: [], hours: [] };
    }
  }
}
