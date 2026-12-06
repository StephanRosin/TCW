# B4: cut-over to PostgreSQL (runbook)

Two independent sources, switched one at a time:

| Source | Apps | SQLite file | Login(s) |
|---|---|---|---|
| `helfer` | Helferpunkte (TrueNAS 3108/3109) | `/mnt/Appspool/apps/tcw-helfer/daten/helfer.sqlite` | `tcw_helfer` |
| `ic` | Spielbetrieb 8092/8093, Waidcup 8096 (Mac Mini) | `~/ic-webseite-claude/data/ic_teams.sqlite` | `tcw_public`, `tcw_admin`, `tcw_waidcup` |

Helferpunkte goes first. **`ic` is blocked** until its apps can reach PostgreSQL from launchd (gate below).

## Safety mechanisms (code)

- `core.cutover` (migration 0002) marks a switched source. The shadow copy (`scripts/pg-copy.ts`,
  `ch.tcw.pg-copy`, TrueNAS cron 12) refuses for a marked source instead of truncating live data.
  Only `tcw_migrator` can change the marker. Copy and marker change share an advisory lock.
- The switched SQLite file gets the table `moved_to_postgres`. Every app and maintenance script that
  opens it through `openDatabase`/`openHelferSqlite` then fails with "… ist auf PostgreSQL umgezogen:
  DATABASE_URL fehlt". So a missing `DATABASE_URL` stops the app instead of writing into a frozen file.
- `scripts/pg-cutover.ts switch|rollback` backs up each SQLite file next to itself
  (`*.vor-switch-…`, `*.vor-rollback-…`), copies, verifies every table (count + sha256) and only then
  sets or clears both markers. During `switch` it holds the SQLite write lock. Both commands can be
  repeated after a failure.
- `rollback` copies PostgreSQL back into the SQLite file. AUTOINCREMENT counters continue after
  the highest id PostgreSQL handed out. It refuses while an app login is connected. That check is
  best effort: an idle pool closes its connections after 10 s, so **also confirm that the apps are
  stopped** (process state below).
- `/api/health` on all four servers runs `select 1` and answers 503 with `ok: false` when the
  database does not answer. `database` says which backend the app uses (`postgres` / `sqlite`).

## Once: prerequisites, in this order

Any other order breaks: migration 0002 needs the role `tcw_helfer`, and the new code's shadow copy
reads `core.cutover`.

1. **Roles:** apply `packages/db/sql/roles.sql` on the live server as `postgres`. It creates the
   login roles without passwords and takes `tcw_writer` away from `tcw_helfer`.
2. **Migration 0002:** `DATABASE_URL=<migrator> tsx scripts/pg-migrate.ts`. Then
   `tsx scripts/pg-cutover.ts status` shows "keine Quelle".
3. **Deploy the code** (Mac Mini and Helferpunkte as in B3). Nothing switches: `/api/health` shows
   `database: "sqlite"`. The nightly copies keep running.

## Helferpunkte

1. **Password:** generate it on the TrueNAS straight into
   `/mnt/Appspool/apps/tcw-helfer/secrets/db.env` (mode 600, owner 950) as
   `DATABASE_URL=postgres://tcw_helfer:<pw>@<host>:3111/tcw?sslmode=verify-full&sslrootcert=…`, using
   the same host and CA as `secrets/helfer-copy.env`. Set it with `ALTER ROLE tcw_helfer PASSWORD …`
   and store it in Vaultwarden "TCW Plattform". Never print it.
   **Until step 4 the file must not exist**, or the next container restart switches without a copy.
   So write it to `db.env.neu` first.
2. **Stop:** delete TrueNAS cron 12 (shadow copy Helferpunkte), then
   `docker compose stop tcw-helfer` and confirm with `docker ps` that it is gone.
3. **Switch:** run it as root, as a one-off container on the same image and volume:
   `docker compose run --rm --no-deps --env-from-file /mnt/Appspool/apps/tcw-postgres/secrets/helfer-cutover.env tcw-helfer node_modules/.bin/tsx scripts/pg-cutover.ts switch --helfer /data/helfer.sqlite`.
   Build `helfer-cutover.env` (mode 600, root) from the shadow URL in `helfer-copy.env` and the
   migrator URL in `postgres.env`, as `TCW_PG_SHADOW_URL=` and `TCW_PG_MIGRATOR_URL=`. Delete it after
   the switch, or keep it for a rollback.
4. `mv db.env.neu db.env`, `docker compose up -d`, then `/api/health` must show
   `{"ok":true,"database":"postgres"}`. Then check one page and one admin save.
5. **Monitoring:** take `helfer-copy.ok` off the t640 watcher (`hole.sh`), otherwise it alarms after 30 h.

**Rollback:** stop the container, `mv db.env db.env.aus`, run the same one-off container with
`rollback --helfer /data/helfer.sqlite`, start it, and `/api/health` must show `database: "sqlite"`.
Re-create cron 12.

## Spielbetrieb + Waidcup (`ic`): gate

**Blocked:** Node started by launchd on the Mac Mini cannot reach the LAN (macOS "Local Network",
`EHOSTUNREACH`). Measured on 06.12.2026: LaunchAgent and LaunchDaemon (with `UserName`) both
`EHOSTUNREACH`; Apple's `nc`/`curl` from a LaunchAgent reach the TrueNAS; Node started over SSH works.
The cut-over CLI itself runs over SSH and would succeed. The apps restarted by launchd would then fail.

**Gate before anything is stopped:** an instance started by launchd, the same way as the real
apps, on a spare port with `DATABASE_URL` reports `/api/health` → `{"ok":true,"database":"postgres"}`.

After the gate, the procedure mirrors Helferpunkte:
1. Passwords for `tcw_public`, `tcw_admin`, `tcw_waidcup` into one env file per app outside the
   repo; the `bin/run-*.sh` wrappers source it.
2. Unload `ch.tcw.pg-copy`, stop all three LaunchAgents, and confirm with `lsof data/ic_teams.sqlite`
   that nothing still holds the file.
3. `bin/run-pg-copy.sh`-style environment: `tsx scripts/pg-cutover.ts switch --ic data/ic_teams.sqlite`.
4. Activate the env files and start the apps. All three must show `database: "postgres"`, then run the
   page checks of the B3 deploy.

**Before `ic` goes live, also settle:**
- **Restore drill:** it compares a restore with live. After the switch, the tournament refresh
  writes every 30 min, so live moves away from the restore point. The reference has to be taken at
  the restore target (see open questions in the PR).
- **Readers of the frozen `ic_teams.sqlite`:**
  - The t640 backup pull would keep fetching a file that never changes. Backups then come from
    pgBackRest and pg_dump.
  - The `state/pg-copy.ok` stamp ages and the watcher alarms after 30 h.
  - The CM tool `tools_backfill_results.py --tcw-db` reads `ic_teams.sqlite`.
  - `scripts/migrate.ts`, `seed-waidcup-test-data.ts` and the other maintenance scripts use
    `openDatabase` and refuse the moved file, which is correct.
