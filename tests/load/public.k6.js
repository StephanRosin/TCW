// k6 load run for the public apps (Spielbetrieb, Waidcup, Helfer-Anmeldung), DB-only endpoints.
// Excluded on purpose: /api/matches, /api/ic, /api/tc (SwissTennis), /api/courts (GotCourts), /api/webcam.
// Run against local servers started with TRUSTED_PROXY=127.0.0.1: each virtual visitor sends its own
// X-Real-IP, so the per-visitor rate limit applies as behind NPM.
//   k6 run -e SB=http://localhost:8090 -e WC=http://localhost:8096 -e HF=http://localhost:3197 tests/load/public.k6.js
/* global __ENV, __VU, __ITER */
import http from "k6/http";
import { check, sleep } from "k6";

const SB = __ENV.SB, WC = __ENV.WC, HF = __ENV.HF;
const RATE = Number(__ENV.RATE || 20); // page views per second at the plateau

export const options = {
  scenarios: {
    pages: {
      executor: "ramping-arrival-rate",
      startRate: 1, timeUnit: "1s", preAllocatedVUs: 50, maxVUs: 400,
      stages: [{ target: RATE, duration: "30s" }, { target: RATE, duration: "60s" }, { target: 0, duration: "10s" }],
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{app:sb}": ["p(95)<100"],
    "http_req_duration{app:wc}": ["p(95)<100"],
    "http_req_duration{app:hf}": ["p(95)<100"],
  },
};

// One page view = the API calls that page makes. Weights: a Waidcup weekend, most visitors on the draw.
const PAGES = [
  { w: 30, app: "wc", base: () => WC, calls: ["/api/waidcup/matches", "/api/waidcup/live"] },
  { w: 20, app: "wc", base: () => WC, calls: ["/api/waidcup/order-of-play", "/api/waidcup/live"] },
  { w: 15, app: "wc", base: () => WC, calls: ["/api/waidcup/brackets"] },
  { w: 15, app: "sb", base: () => SB, calls: ["/api/settings", "/api/teams"] },
  { w: 5, app: "sb", base: () => SB, calls: ["/api/settings", "/api/ticker"] },
  { w: 5, app: "sb", base: () => SB, calls: ["/api/settings", "/api/tournaments", "/api/agenda", "/api/ranking-changes"] },
  { w: 10, app: "hf", base: () => HF, calls: ["/api/config", "/api/events"] },
];
const TOTAL = PAGES.reduce((n, p) => n + p.w, 0);

export default function pageView() {
  let pick = Math.random() * TOTAL;
  const page = PAGES.find((p) => (pick -= p.w) < 0);
  const ip = `10.${__VU % 250}.${(__ITER >> 8) % 250}.${__ITER % 250}`;
  const res = http.batch(page.calls.map((path) => ["GET", page.base() + path, null, { headers: { "X-Real-IP": ip }, tags: { app: page.app, name: path } }]));
  for (const r of res) check(r, { "status 200": (x) => x.status === 200 });
  sleep(0.1);
}
