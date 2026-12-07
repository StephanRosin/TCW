/**
 * Anmeldung und Benutzerverwaltung (@tcw/auth). Passkeys über die WebAuthn-JSON-Helfer des
 * Browsers (Chrome/Edge 129+, Firefox 119+, Safari 18.4+); ältere Browser bekommen eine Meldung.
 */
import { ApiError, request } from "./adminClient.js";

export type Module = "ic_teams" | "waidcup" | "persons" | "helfer" | "users";
export type Level = "read" | "write";
export type Permissions = Partial<Record<Module, Level>>;

export interface Me {
  userId: number;
  email: string;
  displayName: string;
  permissions: Permissions;
}

export interface AdminUser {
  id: number;
  email: string;
  displayName: string;
  disabled: boolean;
  passkeys: number;
  permissions: Permissions;
}

export interface Passkey {
  id: string;
  createdAt: string;
  lastUsedAt: string | null;
  deviceType: string;
  backedUp: boolean;
}

export interface AuditRow {
  id: number;
  at: string;
  actor: string;
  action: string;
  target: string | null;
  ip: string | null;
  detail: string;
}

const post = <T,>(url: string, body?: unknown): Promise<T> =>
  request<T>(url, { method: "POST", ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

function webAuthn(): typeof PublicKeyCredential {
  if (typeof PublicKeyCredential === "undefined" || !("parseRequestOptionsFromJSON" in PublicKeyCredential)) {
    throw new Error("Dieser Browser kann keine Passkeys. Bitte einen aktuellen Browser verwenden.");
  }
  return PublicKeyCredential;
}

/** The browser's WebAuthn errors are English and technical; these are the ones people actually meet. */
async function inBrowser<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotAllowedError") throw new Error("Abgebrochen oder Zeit abgelaufen.", { cause: error });
    if (error instanceof DOMException && error.name === "InvalidStateError") throw new Error("Auf diesem Gerät gibt es schon einen Passkey für dieses Konto.", { cause: error });
    throw error;
  }
}

async function createPasskey(options: PublicKeyCredentialCreationOptionsJSON): Promise<unknown> {
  const credential = await inBrowser(() => navigator.credentials.create({ publicKey: webAuthn().parseCreationOptionsFromJSON(options) }));
  return (credential as PublicKeyCredential).toJSON();
}

/** Logs in with a passkey of this device or a synced one; also the step-up before sensitive actions. */
export async function passkeyLogin(): Promise<void> {
  const options = await post<PublicKeyCredentialRequestOptionsJSON>("/api/auth/login/options");
  const credential = await inBrowser(() => navigator.credentials.get({ publicKey: webAuthn().parseRequestOptionsFromJSON(options) }));
  await post("/api/auth/login/verify", { response: (credential as PublicKeyCredential).toJSON() });
}

/** Runs an action; if the server wants a fresh login first, logs in with the passkey and tries once more. */
export async function withReauth<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (!(error instanceof ApiError && error.reauth)) throw error;
    const before = (await authApi.me()).userId;
    await passkeyLogin();
    // A passkey of another account on this device would continue as that account.
    if ((await authApi.me()).userId !== before) {
      window.location.reload();
      throw new Error("Mit einem anderen Konto angemeldet.", { cause: error });
    }
    return action();
  }
}

export const authApi = {
  me: () => request<Me>("/api/auth/me"),
  logout: () => post("/api/auth/logout"),
  endAllSessions: () => post("/api/auth/sessions/revoke"),

  async redeemInvite(token: string): Promise<void> {
    const options = await post<PublicKeyCredentialCreationOptionsJSON>("/api/auth/invite/options", { token });
    await post("/api/auth/invite/verify", { token, response: await createPasskey(options) });
  },
  consumeMagicLink: (token: string) => post("/api/auth/magic-link/consume", { token }),

  passkeys: () => request<{ items: Passkey[] }>("/api/auth/passkeys").then((d) => d.items),
  addPasskey: () =>
    withReauth(async () => {
      const options = await post<PublicKeyCredentialCreationOptionsJSON>("/api/auth/passkeys/options");
      await post("/api/auth/passkeys/verify", { response: await createPasskey(options) });
    }),
  deviceLink: () => withReauth(() => post<{ link: string }>("/api/auth/passkeys/link")).then((d) => d.link),
  removePasskey: (id: string) => withReauth(() => post("/api/auth/passkeys/remove", { id })),

  users: () => request<{ items: AdminUser[] }>("/api/auth/users").then((d) => d.items),
  createUser: (body: { email: string; displayName: string; permissions: Permissions }) =>
    withReauth(() => post<{ id: number; inviteLink: string }>("/api/auth/users", body)),
  setPermissions: (id: number, permissions: Permissions) =>
    withReauth(() => request(`/api/auth/users/${id}/permissions`, { method: "PUT", body: JSON.stringify({ permissions }) })),
  setDisabled: (id: number, disabled: boolean) =>
    withReauth(() => post(`/api/auth/users/${id}/${disabled ? "disable" : "enable"}`)),
  reinvite: (id: number) => withReauth(() => post<{ inviteLink: string }>(`/api/auth/users/${id}/invite`)),
  endSessions: (id: number) => withReauth(() => post(`/api/auth/users/${id}/sessions/revoke`)),
  /** items: account changes and logins; failures: failed logins and throttle blocks (internet noise). */
  audit: () => request<{ items: AuditRow[]; failures: AuditRow[] }>("/api/auth/audit"),
};

export const canRead = (p: Permissions, m: Module): boolean => p[m] === "read" || p[m] === "write";
export const canWrite = (p: Permissions, m: Module): boolean => p[m] === "write";
