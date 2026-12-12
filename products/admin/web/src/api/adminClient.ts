/**
 * Typisierter Zugriff auf die Admin-API mit aussagekräftiger Fehlerweitergabe.
 */
import type {
  AdminPlayer,
  AdminRankingPlayer,
  AdminTeam,
  AdminTournament,
  AdminTrainingSlot,
  SiteSettings,
} from "@tcw/shared";

/** An API error with its status; `reauth` = the action needs a fresh login (step-up). */
export class ApiError extends Error {
  /** `full`: a full shift or day that the admin may override (409 with `full` from the server). */
  constructor(message: string, readonly status: number, readonly reauth: boolean, readonly full = false) {
    super(message);
  }
}

export async function request<TResponse>(url: string, init?: RequestInit): Promise<TResponse> {
  // Content-Type nur bei vorhandenem Body setzen: ein POST OHNE Body mit
  // "application/json" wird von Fastify als leerer JSON-Body mit 400 abgewiesen
  // (betraf die body-losen Aktions-Endpunkte wie /api/actions/*).
  const headers: Record<string, string> = { ...(init?.headers as Record<string, string> | undefined) };
  if (init?.body !== undefined && init?.body !== null) {
    headers["Content-Type"] = "application/json";
  }
  const response = await fetch(url, { ...init, headers });
  const text = await response.text();
  let data: unknown = {};
  try {
    if (text) data = JSON.parse(text);
  } catch {
    // Eine HTML-Fehlerseite vom Proxy (502, 504, 413) ist kein JSON: bei einem Fehler zählt dann nur der Status.
    if (response.ok) throw new ApiError(`Unerwartete Antwort vom Server (HTTP ${response.status}, kein JSON).`, response.status, false);
  }
  if (!response.ok) {
    // Session ended elsewhere (logout on another device, locked, expired): back to the login screen.
    // Not for the login calls themselves (a failed login is a 401) and /me (the app shows the login screen).
    if (response.status === 401 && !/^\/api\/auth\/(login|invite|magic-link|me)(\/|$)/.test(url)) window.location.reload();
    const { error, reauth, full } = data as { error?: string; reauth?: boolean; full?: boolean };
    throw new ApiError(error ?? `HTTP ${response.status}`, response.status, reauth === true, full === true);
  }
  return data as TResponse;
}

function items<T>(url: string): Promise<T[]> {
  return request<{ items: T[] }>(url).then((data) => data.items);
}

export interface KlassierungStatus {
  running: boolean;
  processed: number;
  total: number;
  updated: number;
  unchanged: number;
  skipped: number;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
}

export const adminApi = {
  teams: () => items<AdminTeam>("/api/teams"),
  createTeam: (body: Record<string, unknown>) => request("/api/teams", { method: "POST", body: JSON.stringify(body) }),
  updateTeam: (id: number, body: Record<string, unknown>) =>
    request(`/api/teams/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteTeam: (id: number) => request(`/api/teams/${id}`, { method: "DELETE" }),

  players: () => items<AdminPlayer>("/api/players"),
  createPlayer: (body: Record<string, unknown>) =>
    request("/api/players", { method: "POST", body: JSON.stringify(body) }),
  updatePlayer: (id: number, body: Record<string, unknown>) =>
    request(`/api/players/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deletePlayer: (id: number) => request(`/api/players/${id}`, { method: "DELETE" }),
  memberSuggest: (q: string) =>
    request<{ items: Array<{ id: number; displayName: string; klassierung: string | null; profileUrl: string | null }> }>(
      `/api/players/members?q=${encodeURIComponent(q)}`,
    ),

  /** version: the state the editor's draft is based on; saving on an outdated one is refused (409). */
  trainingSlots: () => request<{ items: AdminTrainingSlot[]; version: string }>("/api/training-slots"),
  saveTrainingGrid: (gridItems: unknown[], version: string) =>
    request("/api/training-slots/bulk", { method: "POST", body: JSON.stringify({ items: gridItems, version }) }),

  rankingChanges: () => items<AdminRankingPlayer>("/api/ranking-changes"),
  updateRankingChange: (id: number, body: Record<string, unknown>) =>
    request(`/api/ranking-changes/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteRankingChange: (id: number) => request(`/api/ranking-changes/${id}`, { method: "DELETE" }),

  tournaments: () => items<AdminTournament>("/api/tournaments"),
  saveTournaments: (tournamentItems: unknown[]) =>
    request("/api/tournaments", { method: "POST", body: JSON.stringify({ items: tournamentItems }) }),
  refreshTournament: (id: number) => request(`/api/tournaments/${id}/refresh`, { method: "POST" }),

  startKlassierungUpdate: () =>
    request<{ started: boolean; alreadyRunning?: boolean }>("/api/actions/update-klassierung", { method: "POST" }),
  klassierungStatus: () => request<KlassierungStatus>("/api/actions/update-klassierung/status"),
  importMatches: () => request<{ ok: true; count: number; message?: string }>("/api/actions/import-matches", { method: "POST" }),

  settings: () => request<SiteSettings>("/api/settings"),
  saveSettings: (patch: Partial<SiteSettings>) =>
    request<SiteSettings>("/api/settings", { method: "PUT", body: JSON.stringify(patch) }),
};
