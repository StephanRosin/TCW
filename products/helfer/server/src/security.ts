/** Headers and Cloudflare Turnstile of the member app. */

const TURNSTILE = "https://challenges.cloudflare.com";

export const HELFER_SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": [
    "default-src 'self'",
    `script-src 'self' ${TURNSTILE}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    `frame-src ${TURNSTILE}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; "),
  "X-Content-Type-Options": "nosniff",
  // Link pages carry a token in the fragment; no referrer leaves the app (brief).
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Opener-Policy": "same-origin",
};

/** Server-side check of a Turnstile answer; false on any failure (also when Cloudflare is down). */
export async function verifyTurnstile(secret: string, response: string, ip: string): Promise<boolean> {
  if (!response) return false;
  try {
    const result = await fetch(`${TURNSTILE}/turnstile/v0/siteverify`, {
      method: "POST",
      body: new URLSearchParams({ secret, response, remoteip: ip }),
      signal: AbortSignal.timeout(5000),
    });
    return result.ok && ((await result.json()) as { success?: boolean }).success === true;
  } catch {
    return false;
  }
}
