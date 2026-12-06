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
