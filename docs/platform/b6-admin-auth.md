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
  used up in the same transaction that stores the passkey. A new invite cancels the old one.
- **Magic link** (fallback): `…/login#magic=<token>`, 15 min, single use. Refused (503) while no
  mailer is configured; the real mailer comes with C4. The answer is the same whether or not the
  address has an account.

Tokens travel in the URL fragment and the POST body only, never in a query string: request URLs
are logged.

## Limits

| What | Value |
|---|---|
| Session | ends after 12 h without a request, after 7 days in any case |
| Challenge | 5 min |
| Requests per IP on login/invite/magic-link routes | 30 per 15 min |
| Magic-link mails per address | 5 per 15 min |

`purgeExpired` (also `cli purge`) deletes what can no longer be used.

## Break-glass CLI

For when nobody can log in. Runs where the database is reachable as `tcw_admin`; audit actor `cli`.
It may remove the last user manager, the API may not.

    DATABASE_URL=… ADMIN_ORIGIN=https://tcwadmin.sterostxc.ch npm -w @tcw/auth run cli -- user:list

Commands: `user:list`, `user:add <email> <name> [module=level …]` (prints the invite link),
`user:invite`, `user:grant`, `user:revoke`, `user:disable`, `user:enable`, `sessions:revoke`, `purge`.

## Rollback

`ops/postgres/rollback/0004_admin_auth.down.sql` drops the schema with all accounts, passkeys and
the audit log; only sensible before B7 goes live.
