# C5: Helfer member app

`products/helfer/server` (C5a) and `products/helfer/web` (C5b) serve `helfer.sterostxc.ch`. The rules
behind the routes are in `c2-helfer-domain.md`, `c3-identity.md` and `c4-mail.md`. Direct mode only;
collect mode (Waidcup) follows in C6.

## Login and grants

The app connects as **`tcw_member`** (migration 0012), not as `tcw_admin`. The login comes from
`packages/db/sql/roles.sql`, which runs only on a new cluster: on the existing box run it once before
migration 0012 (it is idempotent).

- it reads the plan (events, days, shifts, tasks, windows) and persons, teams, seasons;
- it writes registrations and their windows, tokens, devices, counters and pending guests, inserts into
  the history and the identity audit (no reading back), and creates guests and confirms or adds addresses;
  it deletes only its own device ("vergessen"); cleaning up tokens, counters and guests is the admin's job;
- it may only insert into the mail outbox, because the admin process sends;
- row locks need `UPDATE` on one column, so it has `UPDATE (id)` on `person`, `event_day` and `shift`
  (foreign keys reference `id`, so a change fails);
- it cannot reach `auth`, `spielbetrieb` or `player_registry`, and cannot change the plan or delete
  persons (`packages/db/src/db.test.ts`).

The route tests (`products/helfer/server/src/app.test.ts`) run as `tcw_member`, so a missing grant
fails there.

## Routes

| Route | Who | Does |
|---|---|---|
| `GET /api/events` | anyone | visible events from today on with counts per shift; the device's own entries marked, never other names |
| `POST /api/lookup` | Turnstile | address → persons as "Vorname N." |
| `POST /api/signup` | Turnstile unless the device knows the person | sign-up; `remember` queues a device link to the typed address |
| `POST /api/guest`, `/guest/send`, `/guest/recover` | Turnstile (start) | guest form, its link, or the name-match link to the stored address |
| `POST /api/link/inspect`, `/link/redeem`, `/link/cancel` | the link's token | link pages: what the link is for, the action (POST only), "Austragen" by management link |
| `GET /api/my`, `POST /api/my/cancel` | verified device | "Meine Einsätze" with points; cancel |
| `GET /api/team/:personId` | verified device for that person | "Mein Team": Hauptteam progress, null for guests and persons without a team |
| `POST /api/add-email`, `POST /api/forget` | verified device | extra address; "Dieses Gerät vergessen" |

Every non-GET request must carry the app's own `Origin` (CSRF). Errors: 400 with the German text, 409
for conflicts, 429 for "Zu viele Versuche". Tokens travel in the POST body (from the URL fragment),
never in a URL.

## Cookie, headers, client IP

- Device cookie `__Host-helfer_device` (without prefix over plain http in development): HttpOnly,
  Secure, SameSite=Lax, 12 months; the server stores only its hash.
- CSP `default-src 'self'`, Turnstile allowed for scripts and frames, `frame-ancestors 'none'`,
  `Referrer-Policy: no-referrer`, `Cache-Control: no-store` on `/api`.
- Client IP as in the admin (`TRUSTED_PROXY`, `X-Real-IP` only from that peer): every limit counts per
  real visitor.

## Configuration

| Variable | Meaning |
|---|---|
| `DATABASE_URL` | login `tcw_member` |
| `HELFER_ORIGIN` | own origin, e.g. `https://helfer.sterostxc.ch` (CSRF, cookie prefix); the admin's `HELFER_ORIGIN` for mail links must match |
| `HELFER_HOST`, `HELFER_PORT` | listen address (default `127.0.0.1:3110`) |
| `TRUSTED_PROXY` | address of NPM |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET` | Cloudflare Turnstile; unset = off. The secret only in the service's env |

## Not yet

"Mein Team" uses the standard singles count per team (`einzelFuerTeam`); the Helferpunkte admin's own
count moves into core with C8. Going public needs Brevo (mail is off live), the Turnstile keys and an
NPM proxy host.
