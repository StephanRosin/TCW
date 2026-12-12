// Client of products/helfer/server. Types mirror packages/core/src/services/helfer/member-views.ts.

export interface PersonChoice { id: number; label: string }
export interface MemberShift {
  id: number; label: string; starts: string; ends: string; min: number; max: number;
  taken: number; waitlist: number; open: boolean; mine: { personId: number; status: string }[];
}
export interface DayReport { dayId: number; wholeDay: boolean; windowIds: number[] }
export interface MemberCollectDay {
  need: number | null; taken: number; waitlist: number; open: boolean;
  windows: { id: number; label: string; starts: string; ends: string }[];
  mine: { personId: number; status: string; wholeDay: boolean; windowIds: number[] }[];
}
export interface MemberEvent {
  id: number; name: string; link: string; points: number; mode: string; urgent: boolean;
  days: { id: number; day: string; shifts: MemberShift[]; collect?: MemberCollectDay }[];
}
export interface MemberRegistration {
  id: number; personId: number; event: string; points: number; day: string;
  shift: { label: string; starts: string; ends: string; startsAt: string; endsAt: string } | null;
  availability: string | null;
  status: string; waitlistPosition: number | null; cancellable: boolean;
}
export interface MemberTeam { id: number; name: string; points: number; forecast: number; target: number; players: number; involved: number; involvedTarget: number }
export interface PendingPreview {
  event: string; day: string;
  shift: { label: string; starts: string; ends: string } | null;
  availability: string | null;
}

/** Fallback when the server sends no message; translated like the server's own messages. */
export const GENERIC_ERROR = "Das hat nicht geklappt. Bitte nochmals versuchen.";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function call<T>(method: "GET" | "POST", url: string, body?: object): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    // Every POST carries the app language (I18nProvider sets it on <html>): the mails it triggers follow it.
    body: body ? JSON.stringify({ ...body, language: document.documentElement.lang }) : undefined,
    credentials: "same-origin",
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new ApiError(data.error ?? GENERIC_ERROR, response.status);
  return data;
}

export const api = {
  config: () => call<{ turnstileSiteKey: string | null }>("GET", "/api/config"),
  events: () => call<{ persons: PersonChoice[]; events: MemberEvent[] }>("GET", "/api/events"),
  lookup: (email: string, turnstile?: string) => call<{ persons: PersonChoice[] }>("POST", "/api/lookup", { email, turnstile }),
  requestDevice: (email: string, turnstile?: string) => call<{ ok: true }>("POST", "/api/device/request", { email, turnstile }),
  signup: (b: { personId: number; shiftId: number; email?: string; note?: string; remember?: boolean; turnstile?: string }) =>
    call<{ status: string; verifyMail: boolean }>("POST", "/api/signup", b),
  signupDays: (b: { personId: number; days: DayReport[]; email?: string; note?: string; remember?: boolean; turnstile?: string }) =>
    call<{ days: ({ dayId: number; status: string } | { dayId: number; error: string })[]; verifyMail: boolean }>("POST", "/api/signup", b),
  guest: (b: { firstName: string; lastName: string; email: string; shiftId?: number; day?: DayReport; note?: string; turnstile?: string }) =>
    call<{ handle: string; choices: string[] }>("POST", "/api/guest", b),
  guestSend: (handle: string) => call<{ ok: true }>("POST", "/api/guest/send", { handle }),
  guestRecover: (handle: string, choice: number) => call<{ ok: true }>("POST", "/api/guest/recover", { handle, choice }),
  inspect: (purpose: string, token: string) =>
    call<{ valid: boolean; label?: string | null; registration?: MemberRegistration | null; preview?: PendingPreview | null; existingLabels?: string[]; alreadyKnown?: boolean }>(
      "POST", "/api/link/inspect", { purpose, token },
    ),
  redeem: (purpose: string, token: string) =>
    call<{ ok: boolean; personId?: number; signup?: { status?: string; error?: string }; offerEmail?: string | null }>("POST", "/api/link/redeem", { purpose, token }),
  linkCancel: (token: string, registrationId: number) => call<{ ok: true }>("POST", "/api/link/cancel", { token, registrationId }),
  my: () => call<{ persons: PersonChoice[]; registrations: MemberRegistration[]; teams: MemberTeam[] }>("GET", "/api/my"),
  cancel: (registrationId: number) => call<{ ok: true }>("POST", "/api/my/cancel", { registrationId }),
  team: (personId: number) => call<{ team: MemberTeam | null }>("GET", `/api/team/${personId}`),
  addEmail: (personId: number, email: string) => call<{ ok: true }>("POST", "/api/add-email", { personId, email }),
  forget: () => call<{ ok: true }>("POST", "/api/forget", {}),
};
