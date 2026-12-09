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
  (foreign keys reference `id`, so a change fails); on `person` also `UPDATE (language)` (0018, mail language);
- it cannot reach `auth`, `spielbetrieb` or `player_registry`, and cannot change the plan or delete
  persons (`packages/db/src/db.test.ts`).

The route tests (`products/helfer/server/src/app.test.ts`) run as `tcw_member`, so a missing grant
fails there.

## Routes

| Route | Who | Does |
|---|---|---|
| `GET /api/events` | anyone | visible events from today on with counts per shift (direct) or per day (collect: need, taken, reserve, windows); the device's own entries marked, never other names |
| `POST /api/lookup` | Turnstile | address → persons as "Vorname N." |
| `POST /api/signup` | Turnstile unless the device knows the person | `shiftId` (direct) or `days: [{dayId, wholeDay, windowIds}]` (collect, one result per day: a day that fails does not stop the others); `remember` queues a device link to the typed address |
| `POST /api/guest`, `/guest/send`, `/guest/recover` | Turnstile (start) | guest form (`shiftId`, or `day` for collect: one day per guest link), its link, or the name-match link to the stored address |
| `POST /api/link/inspect`, `/link/redeem`, `/link/cancel` | the link's token | link pages: what the link is for, the action (POST only), "Austragen" by management link |
| `GET /api/my`, `POST /api/my/cancel` | verified device | "Meine Einsätze" with the IC teams of the device's persons (team sums and forecast only, each team once); cancel |
| `GET /api/my/calendar/:registrationId` | verified device | `.ics` of an own `registered` shift (UTC; all-day while "Einteilung folgt") |
| `GET /api/team/:personId` | verified device for that person | "Mein Team": the team's line of the Helferpunkte page (same season, rules, squad; `memberTeams`), null without a team there |
| `POST /api/add-email`, `POST /api/forget` | verified device | extra address; "Dieses Gerät vergessen" |

Every non-GET request must carry the app's own `Origin` (CSRF). Errors: 400 with the German text, 409
for conflicts, 429 for "Zu viele Versuche". Tokens travel in the POST body (from the URL fragment),
never in a URL.

Every POST body also carries `language`, the app language (`api.ts` adds it from `<html lang>`). The server
accepts `de`, `en`, `fr`, `it`, anything else counts as `de`. Routes that queue a mail store it once the
request is known to speak for the person (sign-up, device link, cancel, extra address) or on the pending guest
(guest form, resend, recovery request); see the C4 doc.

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

## Screens (C5b, `products/helfer/web`)

React and Vite like the admin, tokens and fonts from `@tcw/ui-tokens` (DESIGN.md), mobile first, with
the bottom navigation Events / Meine Einsätze / Mein Team (the last only when a person on the device has
a Hauptteam).

- **Events:** "Jetzt gebraucht" (urgent, as cards with the tag row of the first shift) and "Später in der
  Saison" (compact, badge "Du bist dabei", "x frei", "Voll"). Tapping a card opens it in place and shows
  every shift with its tag row and "Anmelden" (or "Auf die Reserve"). Tags: own place "Du",
  others filled without a name, free below the minimum dashed in the accent colour, free above it dashed
  in the line colour.
- **Sign-up** in a bottom sheet: a known device picks one of its persons; otherwise address, then the
  person ("Lea M."), "Dieses Gerät merken" and an optional note. An unknown address leads to the guest
  form; a name match offers the masked addresses or "Nein, ich bin Gast", then "Schau in dein Postfach"
  (resend after 60 s).
- **Link pages** `/link/<purpose>#<token>`: the token leaves the address bar at once
  (`history.replaceState`); the page explains the link and acts only on the button.
- **Meine Einsätze:** upcoming with "Austragen" or "Von der Reserve nehmen" (with a confirmation step),
  reserve position, the season's past ones, confirmed points, "Dieses Gerät vergessen", Hell/Dunkel.
- **Mein Team:** points and helpers against the targets.

Motion follows the brief's rules with the tokens in `helfer.css`: the sheet dims and blocks the page
behind it (5), enters with ease-out and leaves faster with ease-in (7, 8); cards open in place with the
View Transitions API where available (2, 10, 13); the first list staggers, capped at six rows (6); success
pulses at the card and reveals with a mask (1, 4); skeletons while loading (19). With reduced motion only
short fades remain (20). Not built: drag to dismiss and the "+1" arc (14, 16).

Local run: `DATABASE_URL=… HELFER_ORIGIN=http://127.0.0.1:3110 npm -w @tcw/helfer-member-server run dev`
after `npm -w @tcw/helfer-member-web run build` (the server serves `web/dist`), or `vite` on 5175 with the
API proxied.

## Collect mode (C6a)

Waidcup and other events in `collect` mode: the card lists one row per day with a tag strip
(registered against the day's need) and "x fehlen" / "genug, Reserve offen". A row opens the day sheet:
day tabs with a dot where the device's persons reported or something is picked, the need line,
"Wann kannst du?" with "Ganzer Tag" or windows, and a sticky "Für n Tage anmelden" for the selection
across days. Over the need a day goes to the reserve (FIFO); shifts stay the admin's until the plan is
published, so "Meine Einsätze" shows the reported availability and "Einteilung folgt". A device with
several persons sees each person's state per day and keeps the choice open for the others.

## Not yet

"Mein Team" uses the standard singles count per team (`einzelFuerTeam`); the Helferpunkte admin's own
count moves into core with C8. Going public needs Brevo (mail is off live), the Turnstile keys and an
NPM proxy host.
