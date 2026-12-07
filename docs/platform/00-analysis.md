# 00 – Platform analysis and proposal (Milestone A)

Status: proposal for review, Dec 2026. No code was changed in this milestone.

## How to read the tags

Every finding carries one tag:

- **[repo `file:line`]** – verified in this repository at that place.
- **[verified outside repo]** – checked during the analysis in the maintainer's ops notes or with a
  read-only command against the running system (DNS lookup, HTTP header, NPM config dump). Not part
  of the repo, so treat it as "confirm, but likely true".
- **[assumption – question for Stephan]** – not verifiable from here. Each one is repeated in the
  question list (section 11) with a number `Qn`.

The repository is **public** on GitHub. This document therefore names hosts by role (TrueNAS, Mac
Mini, backup box) and contains no addresses, names or secrets beyond what the repo already holds.

---

## 0. Summary

The prompt's premises mostly hold, but six of them do not match today's system and change the plan:

| # | Prompt assumes | Actually | Consequence |
|---|---|---|---|
| 1 | Existing apps run on TrueNAS | Spielbetrieb (8092/8093) and Waidcup (8096) run as **launchd services on the Mac Mini**, not in Docker; only the Helferpunkte app runs on TrueNAS [verified outside repo] | PostgreSQL on TrueNAS means the Mac Mini apps depend on the network and on TrueNAS, **or** these apps move to TrueNAS containers in milestone B. Decision D1. |
| 2 | Cloudflare proxies the traffic | All TCW hostnames resolve to the home IP directly and answer with `server: openresty` and no `cf-ray` header. Cloudflare is **DNS only** [verified outside repo] | `CF-Connecting-IP` does not exist today. Switching to proxied mode is a separate, reversible step. Decision D6. |
| 3 | NPM overwrites `X-Forwarded-For` | NPM **appends** to it (`proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for`) and sets `X-Real-IP $remote_addr` [verified outside repo, NPM `conf.d/include/proxy.conf`] | Apps must not take the left-most XFF entry. Use `X-Real-IP` from a trusted NPM address only (section 8). |
| 4 | The Helferpunkte page is fed from a Fairgate import | It lives in this repo (`apps/helfer-server`, `apps/helfer-web`) with its **own** `helfer.sqlite`, filled from a board member's evaluation workbook (sheet "Helfer") plus an hourly sync of teams from the public `/api/teams` [repo `apps/helfer-server/src/import-excel.ts:2`, `apps/helfer-server/src/abgleich.ts:12`]. Fairgate appears only as the source of the club agenda [repo `packages/core/src/integrations/tcw-agenda/agenda-source.ts:4`] | There is no Fairgate import to migrate. `core.person` starts from `player_registry` + `players` + the Helferpunkte persons; the Fairgate importer is new work in C. |
| 5 | The Helfer admin is not reachable from outside | A test proxy host for the Helferpunkte admin (`tcwhelfer-admin`) was reachable from outside, protected only by NPM basic auth [verified outside repo] | Conflicted with the rule "admin not publicly routable before admin auth". **Disabled on 6 Dec 2026** (D9). |
| 6 | The DB layer "gets rewritten anyway" | True, and it is the biggest single cost: better-sqlite3 is **synchronous**; about 30 service files and the admin routes call it directly, and every one becomes `async` with PostgreSQL [repo, see 1.4] | This is the real effort of milestone B. It is TypeScript work regardless of the language chosen for new code (section 3). |

### Decisions taken (6 Dec 2026)

These override the recommendations further down where they differ.

| # | Decision |
|---|---|
| D1 | Spielbetrieb and Waidcup **stay on the Mac Mini** and connect to PostgreSQL on TrueNAS over the LAN. CM file, gallery and webcam stay as they are. |
| D2 | All new backend code in **TypeScript/Fastify**. |
| D3 | **PostgreSQL 18.x**. |
| D4 | pgBackRest repository on the **backup box (t640)**, encrypted dumps also copied to the Raspberry Pi. |
| D5 | **Full restructure, grouped by product** (section 6). |
| D6 | Cloudflare **proxied for the TCW hosts only** (tcw, tcw-interclub, waidcup, tcw-cm, tcwhelfer, helfer, tcwadmin) + NPM allow list (Cloudflare ranges, LAN, Tailscale). Everything else stays DNS-only. No Cloudflare Access for now. |
| D7 | Helferpunkte page stays a **separate app**, but moves to the **Platztafel** look. |
| D8 | 2026 helper registrations are migrated as **`completed`**. |
| D9 | The external test host for the Helferpunkte admin was **disabled on 6 Dec 2026**; the admin is LAN/Tailscale-only until `tcwadmin` ships. |
| D10 | **Kysely** on `pg`, plain-SQL migrations. |
| Q4 | PostgreSQL host port **3111**, `hostssl` + `scram-sha-256`, allow list = Mac Mini and the TrueNAS containers only. |
| Q9 | Backup keys in **Vaultwarden**; only the public `age` key and the repo key (mode 600) on the backup box. |
| Q11 | Sender **helfer@sterostxc.ch**, Brevo account still to be created. |
| Q12 | Resolved: every roster player is in exactly one team today (121 players, 121 distinct, local copy), so `is_primary` = the player's current team on the club site; the IC admin can change it later. |
| Q15 | Fairgate export checked (header and counts only): see section 4.3. |
| Q17 | Collect mode only for **Waidcup**; all other events use direct shift sign-up. |

| Q6 | Checked [verified outside repo]: the DDNS updater writes back each record's current `proxied` flag, so proxied records stay proxied. **All TCW hosts resolve through the wildcard `*` record today**; none has its own record. "Proxy TCW only" therefore means creating explicit proxied A records for the seven TCW hosts (an explicit record wins over the wildcard; the updater enumerates all A records and keeps them current). The wildcard itself must stay DNS-only, or Plex and every other host would be proxied too. |
| Q10 | Checked [verified outside repo]: the backup box has ~60 GB free on its root volume plus ~135 GB unallocated in its volume group; today's TCW data is < 1 MB (SQLite), so space is no concern. The Raspberry Pi only accepts password logins and no key is set up for automation; the dump copy needs < 100 MB. Pi access (key for a pull job) is set up in B2. |

Q13 is answered by D8; Q2/Q3 are moot after D1.

Recommendations in one line each (as written before the decisions; see the table above):

- **Language:** stay on TypeScript/Fastify for all new backend code; Rust is defensible but buys
  little here and doubles auth and domain code (section 3).
- **PostgreSQL:** pin **18** (18.7 today) rather than 19.0, which came out on 19 Nov 2026 (section 4).
- **Hosting:** move Spielbetrieb and Waidcup into Docker on TrueNAS during B, next to PostgreSQL;
  this blocks on the CM file dependency and the webcam/gallery paths (section 2.3).
- **Monorepo:** keep the npm workspace layout and add three packages (`db`, `auth`, `ui-tokens`);
  no big-bang restructure (section 6).

---

## 1. Inventory

### 1.1 Apps and packages

| Workspace | Role | Evidence |
|---|---|---|
| `packages/shared` | isomorphic types, i18n, pure domain logic incl. Helferpunkte maths | [repo `packages/shared/src/domain/helfer.ts:94-139`] |
| `packages/core` | DB (better-sqlite3), config, integrations (SwissTennis, MyTennis, GotCourts, CM, agenda, webcam), services | [repo `packages/core/package.json`] |
| `packages/tournament-ui` | shared React components for draws and match lists | [repo `packages/tournament-ui/package.json`] |
| `apps/public-server` + `apps/web-public` | public club / Interclub site | [repo `apps/public-server/src/index.ts:8`] |
| `apps/admin-server` + `apps/web-admin` | LAN admin, runs **all background jobs** | [repo `apps/admin-server/src/jobs.ts:43-73`] |
| `apps/waidcup-server` + `apps/waidcup-public` | Waidcup site incl. 3D tour, small password-protected admin (check-in, payments, OOP refresh) | [repo `apps/waidcup-server/src/admin.ts:1-10`] |
| `apps/helfer-server` + `apps/helfer-web` | Helferpunkte (public summary on 3108, admin on 3109, one process) | [repo `apps/helfer-server/src/index.ts:6-18`] |

Tooling: npm workspaces, TypeScript 5.7, ESLint 10, `node --test` via `tsx`, Vite builds
[repo `package.json`]. 219 test cases in `*.test.ts` [repo, counted]. **No CI workflow in the repo**
(no `.github/`); quality gates are SonarCloud Automatic Analysis and GitHub CodeQL on push
[repo `.sonarcloud.properties`; verified outside repo].

### 1.2 Schema of `ic_teams.sqlite`

Defined idempotently in [repo `packages/core/src/db/schema.ts:12-271`], extended by `ensureColumn`
[repo `packages/core/src/db/connection.ts:15-53`]. Row counts from the local dev copy (not production):

| Area | Tables (local rows) |
|---|---|
| Club and teams | `teams` (14), `players` (121, `team_id`, `captain_status`, `registry_id`), `training_slots` (130), `ranking_changes` (28), `matches` (62), `agenda_events` (29), `settings` (0) |
| Identity | `player_registry` (740: `mytennis_id` unique when set, `name_key`, `display_name`, `klassierung`, `license_number`, `is_tcw_member`, `member_source`) [repo `schema.ts:257-271`] |
| Tournaments | `tournaments` (2), `tournament_events` (25), `tournament_event_extras` (25), `tournament_players` (232), `tournament_matches` (253) |
| Waidcup admin data | `waidcup_payments`, `waidcup_checkin` (keyed by `person_key` = registry id or name key) [repo `schema.ts:198-221`] |
| Import state / caches | `import_state`, `encounter_detail_state`, `swisstennis_cache`, `player_matches` (476) |
| Not in `schema.ts` | `opponent_url_cache` (365 rows locally) – a leftover of the pre-registry era, no code references it [repo, grep finds no use] |

Key properties for the migration:

- `players` holds **only the current season** – there is no season column on `players` or `teams`
  [repo `schema.ts:12-30`]. Team history per season does not exist yet; `core.team_assignment`
  with a season is new.
- `players.registry_id` is a hard FK, the feed tables carry soft nullable registry ids
  [repo `connection.ts:45-52`].
- Timestamps are `TEXT` from `datetime('now')` (UTC, no zone) [repo `schema.ts:19`].

### 1.3 Who reads and writes what

| Process | Mode | Evidence |
|---|---|---|
| `admin-server` | read/write, applies schema on start, runs jobs | [repo `apps/admin-server/src/app.ts:34`] |
| `public-server` | read-only | [repo `apps/public-server/src/app.ts:24`] |
| `waidcup-server` | opens writable once to apply the schema, then read-only; the Waidcup admin opens **extra writable connections** for payments and check-in | [repo `apps/waidcup-server/src/app.ts:52-53`, `apps/waidcup-server/src/admin.ts:81,169,194`] |
| `helfer-server` | own `helfer.sqlite`, never touches `ic_teams.sqlite`; pulls teams over HTTP | [repo `apps/helfer-server/src/index.ts:6`, `abgleich.ts:12`] |
| CM integration | opens the CM app's `cm.db` **read-only by file path** (`CM_PLATZ_DB_PATH`) after each tournament import | [repo `packages/core/src/integrations/cm-platz/reservations.ts:79`, `packages/core/src/config.ts:134`] |

So the vault statement "only the admin process writes" is no longer exact: the Waidcup admin writes
two tables too.

### 1.4 Size of the DB rewrite

Files with direct SQL (`prepare`/`exec`/`transaction`), production code only: `tournament-store.ts`
(24), `player-matches-service.ts` (21), `helfer-server/src/db.ts` (24), `player-registry*.ts` (18),
`waidcup-*-service.ts` (16), `agenda-service.ts` (7), `admin/*.ts` (≈20), plus scripts
(`migrate.ts` 25, `import-live-snapshot.ts` 8) [repo, grep count]. `packages/core/src/services`
alone has ≈5,500 lines. Everything is synchronous better-sqlite3; with PostgreSQL every call chain up
to the Fastify handlers becomes `async`. Tests that build SQLite in memory need a PostgreSQL test
database (Testcontainers or a local instance).

### 1.5 Helferpunkte today

- Tables `einstellungen`, `events`, `teams` (`extern_id` = team id on the public site), `personen`
  (`spieler_id`, `team_verloren`), `einsaetze` (row = registered) [repo `apps/helfer-server/src/db.ts:22-35`].
- One season per database file [verified outside repo].
- Rules in `@tcw/shared` (`teamZiel`, `zielBeteiligte`, `auswerten`, defaults 10 points / 4 singles /
  70 %) [repo `packages/shared/src/domain/helfer.ts:94-139`]. These are exactly the rules the prompt
  wants kept, so they are reused as they are.
- Waidcup assignments were imported once from the Waidcup site's helper plan
  [repo `apps/helfer-server/src/import-waidcup-plan.ts`].
- The public API returns team sums only, guarded by a test [verified outside repo; repo
  `apps/helfer-server/src/app.test.ts`].

---

## 2. Deployment as visible in the repo

### 2.1 Ports, binds and env

| Service | Code default | Live | Bind default | Evidence |
|---|---|---|---|---|
| public | 8090 | 8092 | `0.0.0.0` | [repo `packages/core/src/config.ts:113`] |
| admin | 8091 | 8093 | `127.0.0.1` | [repo `config.ts:114-116`] |
| waidcup | 8096 | 8096 | `0.0.0.0` | [repo `config.ts:130`] |
| helfer public / admin | 3108 / 3109 | same | `0.0.0.0` | [repo `apps/helfer-server/src/index.ts:7-9`] |

Live ports 8092/8093 come from start wrappers on the Mac Mini that are not in the repo
[verified outside repo]. Env is read from process env plus an optional `.env`
(`loadDotEnv`) [repo `config.ts:20,106`]. Secrets in env: `IC_ADMIN_USER/PASSWORD` (optional basic
auth for the admin; without them it logs a warning and runs open) [repo `apps/admin-server/src/auth.ts:4,23`],
`WAIDCUP_ADMIN_PASSWORD` [repo `config.ts:133`], `GC_EMAIL/GC_PASSWORD` for GotCourts
[repo `config.ts:126`].

### 2.2 Build and start

- Spielbetrieb/Waidcup: no backend build; servers run with `tsx` from `src`; frontends need
  `npm run build` [repo `package.json` scripts]. Deployment is file sync to the Mac Mini, no git there
  [verified outside repo].
- Helferpunkte: Docker image from the repo root, `npm ci` for all workspaces, runs as uid 950,
  data volume outside the synced tree, deployed by `apps/helfer-server/deploy.sh` with rsync +
  `docker compose up -d --build --force-recreate` [repo `apps/helfer-server/Dockerfile`,
  `apps/helfer-server/deploy.sh`].

### 2.3 What ties the existing apps to the Mac Mini

These matter for decision D1 (where the apps run after the PostgreSQL cut-over):

1. `cm.db` of the separate CM app (Python, Mac Mini) is read **as a file** [repo `reservations.ts:79`].
   In a TrueNAS container that file is not reachable. Options: a small read endpoint in the CM app,
   a nightly copy, or the CM app's data moving to PostgreSQL later (the prompt plans a CM schema).
2. The Waidcup gallery directory lives on the Mac Mini [repo `config.ts:135`; verified outside repo].
3. The webcam snapshot job reads a camera on the local network [repo `apps/admin-server/src/jobs.ts`];
   from TrueNAS it works if the camera is reachable there [assumption – Q3].
4. Mac Mini backups are pulled daily by the backup box; ic_teams.sqlite is in them
   [verified outside repo].

### 2.4 Infrastructure facts collected outside the repo

All [verified outside repo] unless marked:

- NPM terminates TLS for `*.sterostxc.ch` with a wildcard certificate (DNS-01), so `tcwadmin.` and
  `helfer.` are already covered and already resolve (wildcard A record).
- TrueNAS already runs a **PostgreSQL 16** container for another project, published on host port
  5432 and reachable from the LAN. TCW must get its **own** instance on another port, not share it.
- A backup box pulls nightly, read-only, hard-linked snapshots (30 days) from TrueNAS and the Mac
  Mini. That pattern (pull, not push) is the model for the database backups below.
- Postgres docs: 19.0 released 19 Nov 2026; 18.7 is the current 18.x (12 Nov 2026); next minors
  11 Feb 2027 ([versioning](https://www.postgresql.org/support/versioning/),
  [18.7 release](https://www.postgresql.org/about/news/postgresql-187-1712-1616-1520-1425-and-19-rc-2-released-3442/)).

---

## 3. Language for the new backend code

### What is really at stake

- Milestone B is TypeScript work **in any case**: the three existing servers and `@tcw/core` must move
  to PostgreSQL, and they are TS.
- The central admin (`tcwadmin`) replaces `admin-server`; its auth (passkeys, magic links, sessions,
  permissions) is built once and used by every module.
- The Helferpunkte rules live in `@tcw/shared` and are imported by the frontend as well.

### Comparison for this repo

| Criterion | Fastify (TS) | Rust (axum + sqlx) |
|---|---|---|
| Performance | p95 < 100 ms for a club of a few hundred members is easy; the cost is in PostgreSQL round trips, not the runtime | lower CPU and memory, irrelevant at this load |
| Security | the real risks here are logic (token handling, CSRF, permission checks, rate limits); the language does not decide them. Node needs dependency hygiene (`npm audit`, already done) | memory safety and strong typing; `sqlx` checks queries at compile time, a real plus; smaller dependency surface at run time |
| Reuse | DTO types shared with React; `helfer.ts` rules reused; one auth package for all modules; existing tests, lint, Sonar and CodeQL | none of the TS code; types must be generated (e.g. `ts-rs`) or duplicated; points rules ported and kept in sync |
| Shared admin sessions | trivial: same package | works if sessions are a **language-neutral DB contract**: cookie holds a random token, server stores `sha256(token)` in `auth.admin_session` with user, expiry, last-seen timestamp; permissions in `auth.admin_permission`. Both stacks implement "hash, look up, check module/permission". The auth flows themselves (WebAuthn, magic link) stay in one stack, the other only validates |
| Docker / CI | one image pattern already exists | separate multi-stage image (static binary, small and fast to start); `cargo clippy` / `cargo test` need a CI job, because SonarCloud's Automatic Analysis cannot analyse Rust [verified outside repo]; CodeQL supports Rust |
| Who maintains it | one stack | two stacks for a volunteer project |

### Recommendation

**Fastify + TypeScript for all new backend code**, with:

- a typed query layer on `pg`/`postgres.js` (Kysely as the typed builder, generated from the schema),
- plain-SQL versioned migrations (section 4.4), which keep the door open: a Rust service could run
  against the same schema later without a rewrite,
- the session/permission contract designed as above, so a Rust service *could* join later.

Rust becomes the better choice only if you want the member-facing Helfer API as a separately
hardened service and accept a second auth/permission implementation. Decision D2.

---

## 4. PostgreSQL migration

### 4.1 Version

Pin **PostgreSQL 18** (`postgres:18.7` image digest-pinned, minor updates quarterly). 19.0 is
two and a half weeks old; backup tools and extensions lag a major release for a while
[assumption – check pgBackRest/WAL-G support for 19 before choosing it, Q8]. Moving 18 → 19 later is
one `pg_upgrade` or dump/restore. Decision D3.

### 4.2 Instance, schemas, roles

One container on TrueNAS, own dataset on the NVMe app pool, **not** published on `0.0.0.0`: only on
the Docker network of the TCW containers (and the LAN only if D1 keeps apps on the Mac Mini, then
with `hostssl` + `scram-sha-256` and an allow list for that one host).

| Schema | Content | Owner |
|---|---|---|
| `core` | person, person_email, team, team_assignment (season, `is_primary`), season | `tcw_migrator` |
| `auth` | admin users, permissions, sessions, passkeys, one-time tokens, throttle, audit log (B6: own schema, granted only to `tcw_admin`; core's default grants to `tcw_reader` must not reach sessions) | `tcw_migrator` |
| `spielbetrieb` | the ic_teams tables (teams/players become views over `core` after step 3 below), training, matches, agenda, settings | `tcw_migrator` |
| `tournament` | tournaments, events, players, matches, `player_matches`, import state, caches | `tcw_migrator` |
| `waidcup` | payments, check-in | `tcw_migrator` |
| `helfer` | events, days, shifts, tasks, registrations, history, tokens, outbox | `tcw_migrator` (C) |
| `cm` | later | – |

Roles (all `NOLOGIN` group roles plus one login role per app, password from env):

| Login role | Rights |
|---|---|
| `tcw_migrator` | owns all schemas, used only by the migration job |
| `tcw_public` | `SELECT` on what the public site reads |
| `tcw_waidcup` | `SELECT` on spielbetrieb/tournament, `SELECT, INSERT, UPDATE, DELETE` on `waidcup` |
| `tcw_admin` | read/write on spielbetrieb, tournament, waidcup, core, helfer (the central admin and the jobs) |
| `tcw_helfer` | member app: `SELECT` on core (person, email, team views), read/write on helfer member tables; no access to admin tables |
| `tcw_backup` | `pg_read_all_data` + replication for the backup tool |

### 4.3 Mapping and `core.person`

- `player_registry` keeps its role for **all players seen anywhere** (opponents included, 740 rows).
  It is not the club's person list.
- `core.person` = club people. Seeded from: (a) `players` (current roster, via `registry_id`),
  (b) the Helferpunkte `personen` (matched by `spieler_id` → player, then by name key, like the
  existing sync in `abgleich.ts`), (c) later the Fairgate import. Link `core.person.registry_id →
  player_registry.id` (nullable, unique when set).
- `core.team` from `teams`; `core.team_assignment(person, team, season, is_primary)` from
  `players.team_id` for the current season; `is_primary` initially set when the person is in exactly
  one team, the rest for the IC admin to decide [assumption – Q12].
- De-duplication against Fairgate (C): the current Fairgate contact export (xlsx, Dec 2026) has
  **no contact id** and **one combined name column** [verified outside repo, header and counts only]:
  `Kontakte` (mostly "Last, First"; a few dozen entries carry a household part in parentheses),
  `Primäre E-Mail` (missing for ~9 %, no address used twice in this export), street, postcode, town,
  mobile. Consequences: match on email first, then on the normalised name; `fairgate_contact_id`
  stays NULL until the Fairgate API (FSA) is used; only name and email are imported (address and
  mobile are ignored, data minimisation); entries with parentheses and entries without email go to
  the preview as "needs decision". Ambiguous cases are never auto-merged.
- The Helferpunkte history (2026 registrations) is migrated into `helfer` as events with status
  `registered`, so the page keeps showing 2026 [assumption – Q13: or mark 2026 as `completed`,
  since the season is over?].

### 4.4 Migrations and the one-off move

- Versioned plain-SQL migrations in `packages/db/migrations/NNNN_name.sql`, applied by a small runner
  (or `node-pg-migrate`) with a lock and a `schema_migrations` table. No more "create if not exists
  on start".
- One-off script `scripts/migrate-sqlite-to-pg.ts`: reads both SQLite files read-only, writes in one
  transaction per schema, keeps original ids (`OVERRIDING SYSTEM VALUE`, then reset sequences),
  converts `TEXT` dates to `timestamptz`/`date` (UTC source), drops `opponent_url_cache`.
- Verification built into the script and in its own test: row counts per table, and a checksum per
  table (sha256 over rows sorted by primary key, values normalised to text) compared between source
  and target. Fails loudly on any mismatch.

### 4.5 Cut-over without breaking the frontends

1. B1: PostgreSQL running, schema migrated, nightly **shadow copy** SQLite → PG with the verifier;
   apps still on SQLite.
2. B2: `@tcw/core` ported to async PG behind the same service function names; API responses
   compared byte-for-byte against SQLite for every public endpoint (golden test over seed data) plus
   the screenshot baseline.
3. B3: switch: stop jobs, final copy + verify, start apps with `DATABASE_URL`. SQLite file stays
   untouched next to it.
4. Rollback: point the env back to SQLite and restart (data written in PG after the switch is lost
   unless the reverse export is run – a reverse script for the few admin-written tables is part of B3).
   Keep the SQLite path working for one release, then delete it.

---

## 5. Backups

| Layer | How | Retention |
|---|---|---|
| Continuous | **pgBackRest** (recommended over WAL-G: built-in repository encryption, `verify`, parallel restore, well documented for Docker) with WAL archiving to a repository on the backup box over SSH (pull-friendly via `repo-host`) | full weekly, diff daily, WAL for 14 days → point-in-time restore within 14 days |
| Logical | nightly `pg_dump -Fc` per database, encrypted with `age` to a public key whose private key is **not** on TrueNAS | 30 daily, 12 monthly |
| Existing | ZFS snapshots of the dataset (crash-consistent, fast undo) | as configured today |

- Repository encryption key and `age` private key: stored where your other secrets are; their
  location is documented, never the value [assumption – where, Q9].
- Raspberry Pi vs backup box: the existing pull-based backup box already has the right pattern;
  I propose it as primary repository and the Pi as off-host copy of the dumps only
  [assumption – Q10].
- Restore drill `scripts/ops/restore-drill.sh`: starts a throwaway `postgres:18` container, restores
  the latest backup (and a PITR to "1 h ago"), runs the row-count/checksum verifier plus a few
  domain checks (teams > 0, latest registration timestamp recent), prints a short report. Monthly via
  timer; milestone B is not done before one documented successful drill.

---

## 6. Monorepo structure

**Decided (D5): restructure by product.** Target:

```
products/
  spielbetrieb/{server,web}        today apps/public-server + apps/web-public
  waidcup/{server,web}             today apps/waidcup-server + apps/waidcup-public
  helferpunkte/{server,web}        today apps/helfer-server + apps/helfer-web (public page only)
  helfer/{server,web}              NEW member app (helfer.sterostxc.ch)
  admin/{server,web}               today apps/admin-server + apps/web-admin → central admin (tcwadmin)
packages/
  shared        isomorphic types, i18n, pure rules (incl. helfer points)
  db            pg pool, Kysely types, plain-SQL migrations, runner, test-DB helper
  auth          sessions, passkeys, magic links, permissions, CSRF, client-IP helper
  ui            Platztafel tokens (light/dark), motion tokens, fonts, shared React parts
  core          integrations + services of Spielbetrieb/Waidcup (ported to async PG)
  tournament-ui unchanged
ops/            compose files, deploy scripts, backup + restore drill, break-glass CLI
docs/platform, docs/design
```

Migration path, each step its own PR and each step behaviour-neutral (screenshots unchanged):
(1) move folders with `git mv`, update workspaces, tsconfig references, Dockerfile, deploy scripts
and the Mac Mini start wrappers' paths [assumption – the wrappers are outside the repo and must be
changed in the same deploy]; (2) add `db`, `auth`, `ui`; (3) the PG port. The move is done first,
while the code is still on SQLite, so a broken path shows up on its own and not mixed with the DB
change.

The paragraph below is the original recommendation, kept for the record.

Today's layout is already sensible. A big move (`apps/*` → nested folders) would churn every import,
Docker file and deploy script for little gain. Proposal: **keep the layout, add packages**:

```
packages/shared        unchanged (types, i18n, pure domain incl. helfer rules)
packages/db            NEW: pg pool, Kysely types, migrations, migration runner, test DB helper
packages/auth          NEW: sessions, passkeys, magic links, permission guard, CSRF, trusted-proxy helper
packages/ui-tokens     NEW: Platztafel CSS tokens (light/dark), motion tokens, self-hosted fonts
packages/core          ported to async PG; keeps integrations and services
packages/tournament-ui unchanged
apps/public-server, apps/web-public, apps/waidcup-*   unchanged except DB access
apps/admin-server + apps/web-admin  → become the central admin (tcwadmin), modules ic_teams/helfer/waidcup/persons
apps/helfer-server + apps/helfer-web → become the Helfer-App (helfer.) and serve the Helferpunkte page
docs/platform, docs/design   NEW
```

Migration path, each step a PR: add `packages/db` + migrations (no app uses it) → shadow copy →
port `core` → switch → `packages/auth` + admin login → only then the public hostname for the
admin. A `.github/workflows/ci.yml` (lint, typecheck, test with a PG service, build all apps,
`npm audit`) is added in the first B PR, because a DB migration without CI is too risky.

---

## 7. Hostnames

| Host | Proposal | Notes |
|---|---|---|
| `tcwadmin.sterostxc.ch` | central admin, passkey RP ID | resolves already through the wildcard; needs an NPM proxy host **only after** the auth PR is deployed [verified outside repo for DNS] |
| `helfer.sterostxc.ch` | Helfer-App | |
| `tcwhelfer.sterostxc.ch` | **move into the Helfer-App** as a public page (`/punkte`) and keep the old host as a 301 redirect | one server, one data source, no second sync; the existing "Ein Platz, ein Netz" look can stay for that page [assumption – Q14] |
| `tcwhelfer-admin.` | remove once the central admin is live | Q5 |

Cookies: all new cookies use the `__Host-` prefix, so they are host-only, `Secure`, `Path=/`, and
cannot be overwritten by another app on a sibling subdomain ("cookie tossing"), which matters because
other apps share `sterostxc.ch`. No `Domain` attribute anywhere.

---

## 8. Request path and client IP

Today: Internet → NPM (TLS) → app. Cloudflare only resolves DNS [verified outside repo].

Findings:

- NPM sets `X-Real-IP $remote_addr` and **appends** to `X-Forwarded-For`; its `nginx.conf` trusts
  private ranges and a list of CDN ranges via `set_real_ip_from` with `real_ip_header X-Real-IP`
  [verified outside repo]. A client can send its own `X-Forwarded-For`; only the right-most hop added
  by NPM is trustworthy.
- `public-server`, `admin-server` and `waidcup-server` set no `trustProxy` [repo, grep finds none], so
  behind NPM every visitor has NPM's IP; the global rate limits [repo `apps/public-server/src/app.ts:28`,
  `apps/waidcup-server/src/app.ts:56`] therefore count all visitors as one client.
- `helfer-server` trusts all private ranges [repo `apps/helfer-server/src/app.ts:30-33,93`], which
  includes every Docker network on the host.

Proposal (all apps, in `packages/auth`):

1. Trust exactly one proxy address: the NPM container/host address, configured per environment
   (`TRUSTED_PROXY=…`), no ranges.
2. Client IP = `X-Real-IP` if the TCP peer is that proxy, otherwise the peer. Ignore
   `X-Forwarded-For`.
3. If D6 switches Cloudflare to proxied: on the TCW proxy hosts in NPM set
   `real_ip_header CF-Connecting-IP` with `set_real_ip_from` = Cloudflare's published ranges (NPM
   already ships them in `ip_ranges.conf`), so `$remote_addr` and therefore `X-Real-IP` become the
   visitor's IP. The apps do not change.
4. Origin lock-down, two options:
   - **Cloudflare Tunnel** (`cloudflared` container → NPM): no open inbound port for these hosts; but
     ports 80/443 stay open for the other, non-Cloudflare hosts anyway, so the gain is partial.
   - **Allow list in NPM** for the TCW hosts: `allow` Cloudflare ranges, LAN, Tailscale; `deny all`.
     Simple, keeps the current router forwarding. I recommend this, with a weekly job that refreshes
     the range list.
   Both need Cloudflare proxied mode, which also changes DNS-01 renewals not at all and the DDNS
   script only if it resets the proxied flag [assumption – Q6].
5. Cloudflare Access on `tcwadmin`: optional outer gate; if used, verify `Cf-Access-Jwt-Assertion`
   (signature against the team's JWKS, `aud`, expiry) in the admin before the app login. Requires
   proxied mode.

---

## 9. Phased plan

Every phase is one PR from `main`, stop after opening it.

**Milestone B – Platform**

| Phase | Content | Done when |
|---|---|---|
| B0 | Playwright screenshot baseline (public site key pages in 2 themes, Waidcup key pages, admin, Helferpunkte page); CI workflow | baseline committed, CI green |
| B0.5 | restructure by product (D5): folder move only, paths in Docker/deploy/start wrappers, still on SQLite | identical screenshots, all apps build |
| B1 | `packages/db`, migrations for all existing data, PG container + compose, migration script with verifier, shadow copy | verifier passes against a production copy |
| B2 | backups: pgBackRest + dumps + restore drill script | one documented drill |
| B3 | port `@tcw/core` and the three servers to async PG; golden API tests | identical API output and screenshots |
| B4 | cut-over (+ move to TrueNAS if D1), rollback script | apps live on PG |
| B5 | `core` people/teams/seasons model (incl. `is_primary`), IC admin screens for team assignments | IC admin works on `core` |
| B6 | `packages/auth`: admin users, per-module permissions, passkeys, magic link, invite, sessions, throttling, audit, break-glass CLI | permission tests green |
| B7 | central admin shell (Platztafel tokens) with modules ic_teams/waidcup/persons; **then** NPM host `tcwadmin` | reachable only with login |

**Milestone C – Helfer-App**

| Phase | Content |
|---|---|
| C1 | `docs/design/DESIGN.md`, `packages/ui-tokens`, fonts, theme switch; Fairgate xlsx import with preview, person merge |
| C2 | helfer schema, status transition table, capacity/waitlist/overlap/points logic with tests (race, DST) |
| C3 | identity: email lookup, tokens, verified devices, guest flow, name-match recovery, Turnstile, limits |
| C4 | mail: Brevo `Mailer`, outbox + worker, templates, Mailpit in dev |
| C5 | member UI direct mode (Events, sign-up, Meine Einsätze, Mein Team) |
| C6 | collect mode (Waidcup days, availability windows) + admin shift planner, tasks, publish mails |
| C7 | helfer admin (events CRUD, confirmations, bulk, waitlist, exports, revDSG export/delete) |
| C8 | Helferpunkte page on confirmed points, `tcwhelfer` redirect, k6 run, ops runbook |

### Risks

| Risk | Mitigation |
|---|---|
| Async rewrite of `core` changes behaviour subtly (ordering, transactions) | golden API tests over seed data before/after; port service by service |
| Mac Mini ↔ TrueNAS dependency (if D1 = keep on Mac Mini) | prefer the move; otherwise health check and visible error, no silent fallback |
| CM file dependency breaks silently when moved | explicit read endpoint or copy with a visible "last updated" |
| Public repo | no names, seed data synthetic only, no exported production data in fixtures |
| Passkey RP ID bound to the hostname | decide `tcwadmin` once (done), never rename |
| Mail deliverability on the private domain | SPF/DKIM/DMARC before the first real mail, Brevo tracking off |
| Volunteer bandwidth | phases small enough to review; collect mode is the largest single chunk |

---

## 10. Decisions needed from Stephan

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D1 | Where do Spielbetrieb and Waidcup run after the cut-over? | (a) move to Docker on TrueNAS next to PG; (b) stay on the Mac Mini, connect to PG over the LAN | (a), after solving the CM file, gallery and webcam paths |
| D2 | Backend language for new code | (a) Fastify/TS; (b) Rust (axum+sqlx) for the Helfer API, TS for the rest | (a) |
| D3 | PostgreSQL major | (a) 18.x; (b) 19.x | (a) |
| D4 | Backup tool and target | (a) pgBackRest to the backup box, dumps also to the Pi; (b) WAL-G to the Pi | (a) |
| D5 | Monorepo | (a) keep layout + add `db`/`auth`/`ui-tokens`; (b) full restructure | (a) |
| D6 | Cloudflare mode for TCW hosts | (a) switch to proxied + NPM allow list; (b) proxied + Tunnel; (c) stay DNS-only, rely on app-level limits | (a) |
| D7 | Helferpunkte page | (a) move into the Helfer-App, old host redirects; (b) keep separate app reading PG | (a) |
| D8 | 2026 helper data | (a) migrate as `registered`; (b) migrate as `completed`; (c) leave in the old file | (b) if 2026 counts as done, otherwise (a) |
| D9 | Order of the existing basic-auth/Helfer test admin host | (a) remove now; (b) keep until B7 | (b), but with the risk written down |
| D10 | ORM/query layer | (a) Kysely on `pg`; (b) Drizzle; (c) raw `postgres.js` | (a) |

## 11. Questions

1. **Q1** Is moving Spielbetrieb and Waidcup off the Mac Mini acceptable (D1)? Does anything else on the Mac Mini depend on them?
2. **Q2** Can the CM app expose its confirmed reservations over HTTP, or should the CM data move to the `cm` schema in a later milestone?
3. **Q3** Is the webcam reachable from TrueNAS containers, and can the Waidcup gallery move to a TrueNAS dataset?
4. **Q4** Which TrueNAS dataset and pool should PostgreSQL use, and which host port is free for it (5432 is taken)?
5. **Q5** Should the existing external test host for the Helferpunkte admin stay until the central admin ships?
6. **Q6** Does the DDNS updater preserve Cloudflare's "proxied" flag when it rewrites records?
7. **Q7** Are there other `*.sterostxc.ch` apps that must stay DNS-only (e.g. Plex, game servers)? Proxied mode only covers HTTP(S).
8. **Q8** OK to start on 18 and upgrade to 19 after its first minor release?
9. **Q9** Where should the backup encryption keys live (password manager entry name)?
10. **Q10** Which machine should hold the pgBackRest repository, the backup box or the Raspberry Pi, and how much disk is free there?
11. **Q11** Which address on `sterostxc.ch` should send mail, and is the Brevo account already set up?
12. **Q12** For people in several IC teams, who decides the Hauptteam the first time – you, or a rule (e.g. the higher-ranked team)?
13. **Q13** Should 2026 registrations count as confirmed (D8)?
14. **Q14** Should the Helferpunkte page keep its own look ("Ein Platz, ein Netz") or move to Platztafel?
15. **Q15** Fairgate export: which columns does the xlsx contain (contact id, first/last name, email, more)? A header row without data would be enough.
16. **Q16** Does the club want Cloudflare Access (email PIN) in front of `tcwadmin` from day one?
17. **Q17** Are there more Waidcup-like events in collect mode besides Waidcup and Waidcup Next-Gen?

## 12. Skills used for UI work

`ui-motion-ux-principles` is available in this environment and will be loaded before any UI phase;
its checklist goes into each UI PR. The `impeccable` design skill is installed as well and will be
used alongside `DESIGN.md` (which already follows its "Operate surface" vocabulary). Neither was
needed for this document.
