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

/**
 * @fastify/rate-limit options for a public app behind NPM: one budget per visitor, not one for the
 * proxy that all visitors share, and only for /api/ (a page with its photos is a hundred files).
 */
export function publicRateLimit(trustedProxy: string, max: number) {
  return {
    max,
    timeWindow: "1 minute",
    keyGenerator: (request: FastifyRequest): string => clientIp(request, trustedProxy),
    // The matched route, not the raw URL: "/%61pi/…" reaches an /api/ route but does not start with it.
    allowList: (request: FastifyRequest): boolean => !(request.routeOptions.url ?? "").startsWith("/api/"),
  };
}
