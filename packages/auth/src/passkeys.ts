/**
 * Passkeys (WebAuthn) via @simplewebauthn/server. User verification is required and credentials
 * are discoverable, so logging in needs no email. Challenges are single use, live five minutes and
 * are bound to the browser by the hash of a cookie value.
 */
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { LIFETIMES, type AuthConfig, type AuthDb } from "./context.js";
import { hashToken, newToken } from "./tokens.js";

type ChallengePurpose = "register" | "login";

async function storeChallenge(
  db: AuthDb, now: Date, purpose: ChallengePurpose, challenge: string, userId: number | null, tokenHash: Buffer | null,
): Promise<string> {
  const binding = newToken();
  await db.insertInto("webauthn_challenge").values({
    binding_hash: hashToken(binding), purpose, challenge, user_id: userId, token_hash: tokenHash,
    expires_at: new Date(now.getTime() + LIFETIMES.challengeMs),
  }).execute();
  return binding;
}

/** Takes the challenge bound to this browser out of the table (single use). */
function takeChallenge(db: AuthDb, now: Date, binding: string, purpose: ChallengePurpose) {
  return db.deleteFrom("webauthn_challenge")
    .where("binding_hash", "=", hashToken(binding))
    .where("purpose", "=", purpose)
    .where("expires_at", ">", now)
    .returning(["challenge", "user_id", "token_hash"])
    .executeTakeFirst();
}

/** Options for a new passkey of `userId`; `tokenHash` is the invite being redeemed, if any. */
export async function registrationOptions(
  db: AuthDb, config: AuthConfig, now: Date, userId: number, tokenHash: Buffer | null,
): Promise<{ options: PublicKeyCredentialCreationOptionsJSON; binding: string }> {
  const user = await db.selectFrom("admin_user").select(["email", "display_name", "webauthn_user_id"]).where("id", "=", userId).executeTakeFirstOrThrow();
  const existing = await db.selectFrom("admin_passkey").select(["credential_id", "transports"]).where("user_id", "=", userId).execute();
  const options = await generateRegistrationOptions({
    rpName: config.rpName,
    rpID: config.rpId,
    userName: user.email,
    userDisplayName: user.display_name,
    userID: new Uint8Array(user.webauthn_user_id),
    attestationType: "none",
    excludeCredentials: existing.map((k) => ({ id: k.credential_id, transports: splitTransports(k.transports) })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  const binding = await storeChallenge(db, now, "register", options.challenge, userId, tokenHash);
  return { options, binding };
}

export interface PendingRegistration {
  userId: number;
  tokenHash: Buffer | null;
  credential: { id: string; publicKey: Uint8Array; counter: number; transports: string; deviceType: string; backedUp: boolean };
}

/** Verifies the browser's answer; storing the passkey is left to the caller's transaction. */
export async function verifyRegistration(
  db: AuthDb, config: AuthConfig, now: Date, binding: string, response: RegistrationResponseJSON,
): Promise<PendingRegistration | null> {
  const challenge = await takeChallenge(db, now, binding, "register");
  if (!challenge?.user_id) return null;
  const result = await verifyRegistrationResponse({
    response,
    expectedChallenge: challenge.challenge,
    expectedOrigin: config.origin,
    expectedRPID: config.rpId,
    requireUserVerification: true,
  }).catch(() => null);
  if (!result?.verified) return null;
  const { credential, credentialDeviceType, credentialBackedUp } = result.registrationInfo;
  return {
    userId: challenge.user_id,
    tokenHash: challenge.token_hash,
    credential: {
      id: credential.id,
      publicKey: credential.publicKey,
      counter: credential.counter,
      transports: (credential.transports ?? []).join(","),
      deviceType: credentialDeviceType,
      backedUp: credentialBackedUp,
    },
  };
}

export async function storePasskey(db: AuthDb, now: Date, pending: PendingRegistration): Promise<void> {
  const c = pending.credential;
  await db.insertInto("admin_passkey").values({
    credential_id: c.id, user_id: pending.userId, public_key: Buffer.from(c.publicKey), counter: c.counter,
    transports: c.transports, device_type: c.deviceType, backed_up: c.backedUp, created_at: now,
  }).execute();
}

export async function authenticationOptions(
  db: AuthDb, config: AuthConfig, now: Date,
): Promise<{ options: PublicKeyCredentialRequestOptionsJSON; binding: string }> {
  const options = await generateAuthenticationOptions({ rpID: config.rpId, userVerification: "required" });
  const binding = await storeChallenge(db, now, "login", options.challenge, null, null);
  return { options, binding };
}

/** The active user the passkey belongs to, or null. Updates counter and last use. */
export async function verifyAuthentication(
  db: AuthDb, config: AuthConfig, now: Date, binding: string, response: AuthenticationResponseJSON,
): Promise<number | null> {
  const challenge = await takeChallenge(db, now, binding, "login");
  if (!challenge || typeof response.id !== "string") return null;
  const key = await db
    .selectFrom("admin_passkey as k")
    .innerJoin("admin_user as u", "u.id", "k.user_id")
    .select(["k.credential_id", "k.public_key", "k.counter", "k.transports", "k.user_id", "u.webauthn_user_id"])
    .where("k.credential_id", "=", response.id)
    .where("u.disabled_at", "is", null)
    .executeTakeFirst();
  if (!key) return null;
  // A discoverable credential names its user; it must be the one the passkey was stored for.
  const handle: unknown = response.response?.userHandle;
  if (handle !== undefined && (typeof handle !== "string" || Buffer.from(handle, "base64url").compare(key.webauthn_user_id) !== 0)) return null;
  const result = await verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge.challenge,
    expectedOrigin: config.origin,
    expectedRPID: config.rpId,
    credential: { id: key.credential_id, publicKey: new Uint8Array(key.public_key), counter: key.counter, transports: splitTransports(key.transports) },
    requireUserVerification: true,
  }).catch(() => null);
  if (!result?.verified) return null;
  await db.updateTable("admin_passkey")
    .set({ counter: result.authenticationInfo.newCounter, last_used_at: now })
    .where("credential_id", "=", key.credential_id)
    .execute();
  return key.user_id;
}

function splitTransports(value: string): string[] | undefined {
  return value === "" ? undefined : value.split(",");
}
