/**
 * Typisierter Zugriff auf die Waidcup-API. Eventnamen werden hier zentral
 * fürs Display aufbereitet (Aktiv-Kürzel "A" entfernt), damit alle Ansichten
 * (Chips, Matchliste, Live-Board, Kiosk) dieselben Namen zeigen.
 */
import type {
  TournamentEventView,
  TournamentMatch,
  WaidcupDeskResponse,
  WaidcupGalleryResponse,
  WaidcupLiveMatch,
  WaidcupLiveResponse,
  WaidcupPaymentStatus,
  WaidcupResults,
} from "@tcw/shared";
import { displayEventName } from "../lib/events.js";

/** Zahlung und heutige Anwesenheit einer Person am Empfang. */
export interface DeskState { status: WaidcupPaymentStatus; present: boolean }

async function fetchJson<TResponse>(url: string): Promise<TResponse> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} bei ${url}`);
  }
  return (await response.json()) as TResponse;
}

function withDisplayName<T extends { eventName: string }>(item: T): T {
  return { ...item, eventName: displayEventName(item.eventName) };
}

export const waidcupApi = {
  brackets: async (): Promise<{ events: TournamentEventView[]; playerUrls: Record<string, string> }> => {
    const data = await fetchJson<{ events: TournamentEventView[]; playerUrls: Record<string, string> }>(
      "/api/waidcup/brackets",
    );
    return { events: data.events.map(withDisplayName), playerUrls: data.playerUrls };
  },
  matches: async (): Promise<{ matches: TournamentMatch[]; playerUrls: Record<string, string> }> => {
    const data = await fetchJson<{ matches: TournamentMatch[]; playerUrls: Record<string, string> }>(
      "/api/waidcup/matches",
    );
    return { matches: data.matches.map(withDisplayName), playerUrls: data.playerUrls };
  },
  gallery: async (): Promise<WaidcupGalleryResponse> => fetchJson("/api/waidcup/gallery"),
  live: async (): Promise<WaidcupLiveResponse> => {
    const data = await fetchJson<WaidcupLiveResponse>("/api/waidcup/live");
    return { ...data, now: data.now.map(withDisplayName), upcoming: data.upcoming.map(withDisplayName) };
  },
  orderOfPlay: async (): Promise<{
    today: WaidcupLiveMatch[];
    tomorrow: WaidcupLiveMatch[];
    playerUrls: Record<string, string>;
    results: WaidcupResults;
  }> => {
    const data = await fetchJson<{
      today: WaidcupLiveMatch[];
      tomorrow: WaidcupLiveMatch[];
      playerUrls: Record<string, string>;
      results: WaidcupResults;
    }>("/api/waidcup/order-of-play");
    return {
      today: data.today.map(withDisplayName),
      tomorrow: data.tomorrow.map(withDisplayName),
      playerUrls: data.playerUrls,
      results: {
        ...data.results,
        events: data.results.events.map(withDisplayName),
      },
    };
  },
  admin: {
    session: async (): Promise<{ enabled: boolean; authenticated: boolean }> =>
      fetchJson("/api/waidcup/admin/session"),
    login: async (password: string): Promise<void> => {
      const response = await fetch("/api/waidcup/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "admin", password }),
      });
      if (!response.ok) throw new Error(response.status === 401 ? "invalid" : `HTTP ${response.status}`);
    },
    logout: async (): Promise<void> => {
      const response = await fetch("/api/waidcup/admin/logout", { method: "POST" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    },
    refreshOrderOfPlay: async (): Promise<{
      dates: string[];
      matchesScoped: number;
      written: number;
      extrasUpdated: number;
      at: string;
    }> => {
      const response = await fetch("/api/waidcup/admin/order-of-play/refresh", { method: "POST" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return (await response.json()) as {
        dates: string[];
        matchesScoped: number;
        written: number;
        extrasUpdated: number;
        at: string;
      };
    },
    desk: async (): Promise<WaidcupDeskResponse> => fetchJson("/api/waidcup/admin/desk"),
    setPayment: async (personKey: string, status: WaidcupPaymentStatus): Promise<void> => {
      const response = await fetch("/api/waidcup/admin/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personKey, status }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    },
    /** Rückgängig in einem Schritt; false: inzwischen anders geändert (409), nichts geschrieben. */
    revert: async (personKey: string, expected: DeskState, restore: DeskState): Promise<boolean> => {
      const response = await fetch("/api/waidcup/admin/revert", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personKey, expected, restore }),
      });
      if (response.status === 409) return false;
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return true;
    },
    setCheckin: async (personKey: string, present: boolean): Promise<void> => {
      const response = await fetch("/api/waidcup/admin/checkin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personKey, present }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    },
  },
};
