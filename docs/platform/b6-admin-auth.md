# Admin login (`packages/auth`, B6/B7)

Migration `0004_admin_auth.sql` creates the schema `auth`. Only `tcw_admin` can reach it; the audit
is append-only for that role (`packages/db` tests both). Since B7 the admin (`products/admin`) runs
behind it; the Waidcup and Helferpunkte admins do not yet.

| Table | Holds |
|---|---|
| `admin_user` | email (lower case, unique), display name, random WebAuthn user handle, `disabled_at` |
| `admin_permission` | per user and module (`ic_teams`, `waidcup`, `persons`, `helfer`, `users`): `read` or `write` |
| `admin_session` | sha256 of the cookie token, created/last seen/expires, revoked, IP, user agent |
| `admin_passkey` | WebAuthn credential id, public key, counter, transports |
| `admin_token` | sha256 of invite and magic-link tokens, single use |
| `webauthn_challenge` | single-use challenge, bound to the browser by the hash of a cookie value |
| `throttle` | fixed-window counters |
| `audit` | who did what, never a token |

## Using it in an app

```ts
installAuth(app, openAuthDb(url), { origin, rpId, rpName, trustedProxy, mailer });
app.get("/api/teams", { config: { auth: { module: "ic_teams", level: "read" } } }, handler);
```

- Every `/api` route declares `config.auth` (`"public"`, `"session"` or `{ module, level }`); a
  route without it fails at start-up. `write` includes `read`. Routes outside `/api` (the SPA) are
  open.
- User, disabled state, session and permissions are read from the database on every request, so
  disabling someone or removing a permission works on the next request.
- Non-GET requests must carry the admin's own `Origin` (CSRF); the cookie is
  `__Host-tcw_admin`, `HttpOnly`, `Secure`, `SameSite=Strict`.
- Client IP: `X-Real-IP` only when the TCP peer is `trustedProxy` (NPM), else the peer.
  `X-Forwarded-For` is ignored. A wrong value puts every visitor in one throttle bucket: 30
  anonymous requests would then block logins for everyone for 15 minutes.
- `config.fresh: true` on a route additionally needs a login of at most 10 minutes (step-up); else
  403 with `reauth: true`, and the web app asks for the passkey once and retries (and reloads if the passkey belonged to another account). Adding or removing
  passkeys and every user-management write use it.
- GET routes must not change anything: GET skips the Origin check, and sibling `*.sterostxc.ch`
  sites count as same-site for `SameSite=Strict`.

## The admin app (B7)

| Env | Meaning |
|---|---|
| `ADMIN_ORIGIN` | origin as the browser sees it, e.g. `https://tcwadmin.sterostxc.ch`; the passkey RP ID is its host name, so passkeys only work on that name. Default `http://localhost:5174` (Vite dev) |
| `TRUSTED_PROXY` | address NPM's requests arrive from; empty = trust no `X-Real-IP` |

All IC tabs are module `ic_teams` (GET read, everything else write); "Benutzer" needs `users`,
"Mein Konto" only a session. With an https origin the cookies are `__Host-` and `Secure`, so the
admin works only through `https://tcwadmin…`, not over `http://<lan-ip>:8093`. Expired sessions,
used links and old counters are purged once a day by the admin process.

First account on a fresh database: `cli user:add <email> <name> ic_teams=write users=write`, then
open the printed link on the device that should hold the passkey.

## Login paths

- **Passkey** (main path): discoverable credentials, user verification required, no email needed.
- **Invite**: a user with `users=write` (or the CLI) creates an account and gets a link
  `…/login#invite=<token>` (72 h, single use). Redeeming it registers the first passkey; the invite is
  used up in the same transaction that stores the passkey. A second device is added while logged
  in ("Mein Konto", `/api/auth/passkeys/*`); there a user also removes a passkey (not the last one), which ends their other sessions.
- **Further own devices**: synced passkeys (Google Password Manager, iCloud Keychain) work on every
  device of that account; on any other computer "Mit Passkey anmelden" offers the phone via QR code
  (hybrid, needs Bluetooth). For a device with neither, "Mein Konto → Link für ein weiteres Gerät"
  (`POST /api/auth/passkeys/link`, fresh login) gives an invite-style link for the own account:
  15 min, single use, adds a passkey and keeps the existing ones. Audit `passkey.link`. A new link,
  "Alle meine Sitzungen beenden" and removing a passkey cancel an open link (and an open invite).
- **New login in the same browser** revokes the session that browser had.
- **Lost device**: a new invite (API or `user:invite`) removes all passkeys of the account, ends its
  sessions and cancels older invites. Disabling an account also cancels its open invites and magic
  links; re-enabling does not revive them.
- **Magic link** (fallback): `…/login#magic=<token>`, 15 min, single use. Refused (503) while no
  mailer is configured; the real mailer comes with C4. The answer is the same whether or not the
  address has an account, also in timing: the mail is sent after the response, a mailer failure is
  only logged.

Tokens travel in the URL fragment and the POST body only, never in a query string: request URLs
are logged.

## Limits

| What | Value |
|---|---|
| Session | 365 days from login, used or not (decided 07.12.2026: log in as rarely as possible). Ends earlier by logout, disabling the account or `sessions:revoke` |
| Step-up (passkeys, user management) | login at most 10 min old |
| Challenge | 5 min |
| Link for a further own device | 15 min, single use, at most one open; cancelled by ending sessions, removing a passkey, re-invite or disabling |
| Requests per IP on login/invite/magic-link routes | 30 per 15 min |
| Magic-link mails per address | 5 per 15 min |

**Suspected stolen cookie or lost unlocked device:** a cookie alone cannot add a passkey or manage
users (step-up), but whoever had the device within 10 minutes of a login could. So: "Neu einladen"
in the admin (or `user:invite`), which removes every passkey of the account and ends all its
sessions and cancels open device links. Then check the audit since the suspected theft for `passkey.link`, `passkey.add`, `user.create` and
`user.permissions`. The audit also records `login.failed` and the first refused request per throttle
key and window (`throttle.block`); failed logins at most three per IP and window. The audit view lists these apart from account changes.

## Break-glass CLI

For when nobody can log in. Runs where the database is reachable as `tcw_admin`; audit actor `cli`.
The API refuses any change that leaves no active user manager with a passkey (serialised by an
advisory lock); the CLI may.

    DATABASE_URL=… ADMIN_ORIGIN=https://tcwadmin.sterostxc.ch npm -w @tcw/auth run cli -- user:list

Commands: `user:list`, `user:add <email> <name> [module=level …]` (prints the invite link),
`user:invite`, `user:grant`, `user:revoke`, `user:disable`, `user:enable`, `sessions:revoke`, `purge`.

## Rollback

`ops/postgres/rollback/0004_admin_auth.down.sql` drops the schema with all accounts, passkeys and
the audit log. Before that, roll the admin back to a version with basic auth, or it cannot start
any request that touches `auth`.
