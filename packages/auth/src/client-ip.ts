import type { FastifyRequest } from "fastify";

/**
 * Client address: X-Real-IP only when the TCP peer is the one trusted proxy (NPM sets it from
 * $remote_addr), otherwise the peer itself. X-Forwarded-For is ignored: clients can prepend to it.
 */
export function clientIp(request: FastifyRequest, trustedProxy: string): string {
  const peer = (request.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
  if (trustedProxy !== "" && peer === trustedProxy) {
    const real = request.headers["x-real-ip"];
    if (typeof real === "string" && real.trim() !== "") return real.trim();
  }
  return peer;
}

/** Per visitor and minute. Reading is generous: a club WLAN puts a whole tournament behind one address. */
export const PUBLIC_LIMITS = { read: 1200, write: 120 };

/**
 * @fastify/rate-limit options for a public app behind NPM: one budget per visitor, not one for the
 * proxy that all visitors share, and only for /api/ (a page with its photos is a hundred files).
 * Reads (GET/HEAD) and the rest have separate budgets; `external` route prefixes (fetching from
 * SwissTennis, GotCourts) count as writes, so one visitor cannot multiply requests to those services.
 */
export function publicRateLimit(trustedProxy: string, external: string[] = [], limits = PUBLIC_LIMITS) {
  const isRead = (request: FastifyRequest): boolean =>
    (request.method === "GET" || request.method === "HEAD") &&
    !external.some((prefix) => (request.routeOptions.url ?? "").startsWith(prefix));
  return {
    max: (request: FastifyRequest): number => (isRead(request) ? limits.read : limits.write),
    timeWindow: "1 minute",
    keyGenerator: (request: FastifyRequest): string =>
      `${clientIp(request, trustedProxy)}|${isRead(request) ? "read" : "write"}`,
    // The matched route, not the raw URL: "/%61pi/…" reaches an /api/ route but does not start with it.
    allowList: (request: FastifyRequest): boolean => !(request.routeOptions.url ?? "").startsWith("/api/"),
  };
}
