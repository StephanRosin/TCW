# B6: admin login in `packages/auth`

Migration `0004_admin_auth.sql` creates the schema `auth`. Only `tcw_admin` can reach it; the audit
is append-only for that role (`packages/db` tests both). Nothing in the apps uses it yet: B7 puts it
in front of the central admin.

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
  `X-Forwarded-For` is ignored.

## Login paths

- **Passkey** (main path): discoverable credentials, user verification required, no email needed.
- **Invite**: a user with `users=write` (or the CLI) creates an account and gets a link
  `…/login#invite=<token>` (72 h, single use). Redeeming it registers the first passkey; the invite is
  used up in the same transaction that stores the passkey. A second device is added while logged
  in (`/api/auth/passkeys/*`).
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
| Challenge | 5 min |
| Requests per IP on login/invite/magic-link routes | 30 per 15 min |
| Magic-link mails per address | 5 per 15 min |

**Suspected stolen cookie or lost unlocked device:** `sessions:revoke` and disabling are not enough.
With a session, a thief can register a passkey of their own, and that passkey keeps working. Use
`user:invite` (or "invite again" in the admin): it removes every passkey of the account and ends all
its sessions. Then check the audit since the suspected theft for `passkey.add`, `user.create` and
`user.permissions`.

`purgeExpired` (also `cli purge`) deletes what can no longer be used. It runs only by hand until B7
adds a timer.

## Break-glass CLI

For when nobody can log in. Runs where the database is reachable as `tcw_admin`; audit actor `cli`.
The API refuses any change that leaves no active user manager with a passkey (serialised by an
advisory lock); the CLI may.

    DATABASE_URL=… ADMIN_ORIGIN=https://tcwadmin.sterostxc.ch npm -w @tcw/auth run cli -- user:list

Commands: `user:list`, `user:add <email> <name> [module=level …]` (prints the invite link),
`user:invite`, `user:grant`, `user:revoke`, `user:disable`, `user:enable`, `sessions:revoke`, `purge`.

## Rollback

`ops/postgres/rollback/0004_admin_auth.down.sql` drops the schema with all accounts, passkeys and
the audit log; only sensible before B7 goes live.
