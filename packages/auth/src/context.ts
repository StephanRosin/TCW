/** Configuration and database of the admin auth (schema auth, login tcw_admin). */
import type { Kysely } from "kysely";
import { openPgKysely } from "@tcw/core";
import type { AuthSchema } from "./db-types.js";
import type { Mailer } from "./mailer.js";

export type AuthDb = Kysely<AuthSchema>;

export function openAuthDb(databaseUrl: string): AuthDb {
  if (!databaseUrl) throw new Error("DATABASE_URL fehlt: die Admin-Anmeldung läuft nur auf PostgreSQL.");
  return openPgKysely<AuthSchema>({ connectionString: databaseUrl, searchPath: ["auth"] });
}

export interface AuthConfig {
  /** Origin of the admin as the browser sees it, e.g. https://tcwadmin.sterostxc.ch (also the CSRF check). */
  origin: string;
  /** WebAuthn relying party: the admin's host name. Passkeys are bound to it for good. */
  rpId: string;
  rpName: string;
  /** Address of the one reverse proxy whose X-Real-IP is trusted; empty = trust nobody. */
  trustedProxy: string;
  /** Sends magic links; null = magic links are refused (never logged instead). */
  mailer: Mailer | null;
  /** Injectable clock (tests). */
  now?: () => Date;
}

export const LIFETIMES = {
  /** A session ends this long after login, used or not (decided 07.12.2026: log in as rarely as possible). */
  sessionMaxMs: 365 * 24 * 3_600_000,
  magicLinkMs: 15 * 60_000,
  inviteMs: 72 * 3_600_000,
  /** Link that sets up a passkey on another own device (no sync, no Bluetooth): short, as it may travel by chat. */
  deviceLinkMs: 15 * 60_000,
  challengeMs: 5 * 60_000,
  /** Adding or removing passkeys and managing users needs a login at most this old (step-up). */
  freshLoginMs: 10 * 60_000,
} as const;

/** Who did something, for the audit. */
export interface Actor {
  userId: number | null;
  /** "user:<id>", "cli" or "anonymous" */
  label: string;
  ip?: string | null;
}

export const CLI_ACTOR: Actor = { userId: null, label: "cli" };
