/**
 * Settings every TCW app shares (theme, language): a cookie on sterostxc.ch, so a choice made in one
 * app (tcw., helfer., tcw-cm. …) holds in the others. localStorage stays as fallback and keeps the
 * choice of visitors from before the cookie existed.
 * shortcut: Safari keeps script-set cookies only 7 days; refreshPref() on every load extends them.
 * A server-set cookie would last longer, but every app would need its own endpoint.
 */
const SHARED_DOMAIN = "sterostxc.ch";
// Values are plain ASCII ("dunkel", "en"): no URI decoding, which throws on a malformed cookie.
const ONE_YEAR = 60 * 60 * 24 * 365;

function readCookie(key: string): string | null {
  let cookies: string;
  try {
    cookies = typeof document === "undefined" ? "" : document.cookie;
  } catch {
    return null; // cookies blocked (sandboxed frame)
  }
  for (const part of cookies.split("; ")) {
    if (part.startsWith(`${key}=`)) return part.slice(key.length + 1);
  }
  return null;
}

export function readPref(key: string): string | null {
  const cookie = readCookie(key);
  if (cookie) return cookie;
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // no localStorage (private mode, tests)
  }
}

/** Cookie attributes: shared domain only on sterostxc.ch, Secure only on https (LAN IP and localhost keep working). */
export function cookieFor(key: string, value: string, hostname: string, https: boolean): string {
  const shared = hostname === SHARED_DOMAIN || hostname.endsWith(`.${SHARED_DOMAIN}`);
  return [
    `${key}=${value}`,
    "Path=/",
    `Max-Age=${ONE_YEAR}`,
    "SameSite=Lax",
    ...(shared ? [`Domain=${SHARED_DOMAIN}`] : []),
    ...(https ? ["Secure"] : []),
  ].join("; ");
}

export function writePref(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
  if (typeof document === "undefined") return;
  try {
    document.cookie = cookieFor(key, value, location.hostname, location.protocol === "https:");
  } catch {
    /* cookies blocked: the choice then holds in this app only */
  }
}

/** Renews a stored choice (cookie lifetime, migration from localStorage); without a choice nothing is written. */
export function refreshPref(key: string): void {
  const value = readPref(key);
  if (value) writePref(key, value);
}
