# B4: cut-over to PostgreSQL (runbook)

Two independent sources, switched one at a time:

| Source | Apps | SQLite file | Login(s) |
|---|---|---|---|
| `helfer` | Helferpunkte (TrueNAS 3108/3109) | `/mnt/Appspool/apps/tcw-helfer/daten/helfer.sqlite` | `tcw_helfer` |
| `ic` | Spielbetrieb 8092/8093, Waidcup 8096 (Mac Mini) | `~/ic-webseite-claude/data/ic_teams.sqlite` | `tcw_public`, `tcw_admin`, `tcw_waidcup` |

Helferpunkte goes first. `ic` additionally needs the Homebrew Node on the Mac Mini (below).

## Safety mechanisms (code)

- `core.cutover` (migration 0002) marks a switched source. The shadow copy (`scripts/pg-copy.ts`,
  `ch.tcw.pg-copy`, TrueNAS cron 12) refuses for a marked source instead of truncating live data.
  Only `tcw_migrator` can change the marker. The copy checks under an advisory lock that the marker
  change takes too. The lock does not span the whole switch: a copy that slips in between is caught
  by the verification.
- Writing apps (admin, Waidcup, Helferpunkte) **refuse to start on PostgreSQL** until their source is
  marked: before the switch, the nightly copy would drop every write. A `DATABASE_URL` set too
  early therefore stops the app visibly.
- The switched SQLite file gets the table `moved_to_postgres`. Every app and maintenance script that
  opens it through `openDatabase`/`openHelferSqlite` then fails with "… ist auf PostgreSQL umgezogen:
  DATABASE_URL fehlt". So a missing `DATABASE_URL` stops the app instead of writing into a frozen file.
  The shadow copy refuses such a file too, even if the PostgreSQL marker is missing (a half-finished
  switch). The check happens at open: an app that is still running is not stopped, which is why every
  procedure confirms the process state.
- `scripts/pg-cutover.ts switch|rollback` backs up each SQLite file next to itself
  (`*.vor-switch-…`, `*.vor-rollback-…`), copies, verifies every table (count + sha256) and only then
  sets or clears both markers. During `switch` it holds the SQLite write lock. Both commands can be
  repeated after a failure, and the SQLite marker decides what is left to do:
  - a marked file is not copied again, only verified;
  - `rollback` needs the marker in the file and refuses any other file (never switched, or the
    wrong path) without changing anything;
  - `rollback` removes the file marker last, after `core.cutover`. Every half-finished state therefore
    keeps the file locked, and `rollback` can also back out a half-finished switch.
- `rollback` copies PostgreSQL back into the SQLite file. AUTOINCREMENT counters continue after
  the highest id PostgreSQL handed out. It refuses while an app login is connected. That check is
  best effort: an idle pool closes its connections after 10 s, so **also confirm that the apps are
  stopped** (process state below).
- **Rollback needs identical columns on both sides.** While a rollback must stay possible, do not run
  any migration that adds a column or table.
- `/api/health` on all four servers runs `select 1` and answers 503 with `ok: false` when the
  database does not answer. `database` says which backend the app uses (`postgres` / `sqlite`).

## Once: prerequisites, in this order

Any other order breaks: migration 0002 needs the role `tcw_helfer`, and the new code's shadow copy
reads `core.cutover`. The migrator URL is built from the migrator password in the TrueNAS
`secrets/postgres.env` (that file holds passwords, not URLs) or taken from `~/.config/tcw-postgres.env`
on the Mac Mini.

1. **Roles:** apply `packages/db/sql/roles.sql` on the live server as `postgres`. It creates the
   login roles without passwords and takes `tcw_writer` away from `tcw_helfer`.
2. **Migration 0002:** `DATABASE_URL=<migrator> tsx scripts/pg-migrate.ts`. Then
   `tsx scripts/pg-cutover.ts status` shows "keine Quelle".
3. **`pg_hba.conf`:** run `ops/postgres/deploy.sh`. Only then are the lines for `tcw_helfer` and
   `tcw_migrator` from the Docker networks live; the one-off Helferpunkte container needs both.
4. **Deploy the code** (Mac Mini and Helferpunkte as in B3). Nothing switches: `/api/health` shows
   `database: "sqlite"`. The nightly copies keep running.

**Code rollback** (back to a commit before B4) only while `pg-cutover.ts status` shows "keine
Quelle". The old code knows neither marker, and on a switched source it would write into the frozen
SQLite file. So run `pg-cutover.ts rollback` first.

## Helferpunkte

1. **Password:** generate it on the TrueNAS straight into
   `/mnt/Appspool/apps/tcw-helfer/secrets/db.env` (mode 600, owner 950) as
   `DATABASE_URL=postgres://tcw_helfer:<pw>@<host>:3111/tcw?sslmode=verify-full&sslrootcert=…`, using
   the same host and CA as `secrets/helfer-copy.env`. Set it with `ALTER ROLE tcw_helfer PASSWORD …`
   and store it in Vaultwarden "TCW Plattform". Never print it.
   Write it to `db.env.neu` first: with `db.env` present before the switch, the next container
   restart would stop at "noch nicht auf PostgreSQL umgestellt".
   Then, as root, build `/mnt/Appspool/apps/tcw-postgres/secrets/helfer-cutover.env` (mode 600) with
   `TCW_PG_SHADOW_URL=` (the shadow URL from `helfer-copy.env`) and `TCW_PG_MIGRATOR_URL=` (built from
   the migrator password in `postgres.env`). Keep it until a rollback is no longer wanted.
2. **Preflight, before anything is stopped:** the same one-off container as in step 4, with `status`
   and additionally `--env-from-file /mnt/Appspool/apps/tcw-helfer/secrets/db.env.neu`. It must print
   "keine Quelle" and "App-Login erreichbar: tcw_helfer". That proves the `pg_hba` lines, the CA path in the
   container and all three URLs.
3. **Stop:** disable TrueNAS cron 12 (shadow copy Helferpunkte), then
   `docker compose stop tcw-helfer` and confirm with `docker ps` that it is gone.
4. **Switch:** run it as root, as a one-off container on the same image and volume:
   `docker compose run --rm --no-deps --env-from-file /mnt/Appspool/apps/tcw-postgres/secrets/helfer-cutover.env tcw-helfer node_modules/.bin/tsx scripts/pg-cutover.ts switch --helfer /data/helfer.sqlite`.
5. `mv db.env.neu db.env`, `docker compose up -d`, then `/api/health` must show
   `{"ok":true,"database":"postgres"}`. Then check one page and one admin save.
6. **Monitoring:** comment out `tcw_helfer_kopie` in `~/wacht/stempel.conf` on the t640, otherwise
   the watcher alarms after 30 h.

**Rollback:** stop the container, `mv db.env db.env.aus`, run the same one-off container with
`rollback --helfer /data/helfer.sqlite`, start it, and `/api/health` must show `database: "sqlite"`.
Re-enable cron 12 (`midclt call cronjob.update 12 '{"enabled": true}'`) and the `tcw_helfer_kopie`
line on the t640.

## Spielbetrieb + Waidcup (`ic`): Node and gate

**Node:** on the Mac Mini, Node started by launchd reaches the LAN only if macOS "Local Network"
allows that exact binary. The rule is stored per path and build in
`/Library/Preferences/com.apple.networkextension.plist`. Measured on 06.12.2026 from a LaunchAgent:
- Homebrew `/opt/homebrew/opt/node@22/bin/node` (22.22.1, allowed earlier): reaches the TrueNAS.
- `~/.local/node22/bin/node` (22.23.1, what the wrappers use today): `EHOSTUNREACH`. A LaunchDaemon
  with `UserName` fails the same way.

So for the cut-over the `bin/run-*.sh` wrappers put `/opt/homebrew/opt/node@22/bin` first in `PATH`.
`node@22` is pinned (`brew pin`, since 06.12.2026) so an upgrade cannot swap the binary. A new build
needs the permission again (a click on the Mac Mini screen), and until then the apps lose the database, which
`/api/health` shows as 503.

**Gate before anything is stopped:** an instance started by launchd, the same way as the real
apps, on a spare port with `DATABASE_URL`: `/api/health` → `{"ok":true,"database":"postgres"}`, and
the pages are identical to the live ones. First passed on 06.12.2026 with the Homebrew Node: a
read-only public instance on 127.0.0.1:8099; teams, matches, tournaments and ticker identical to
8092; no error after the idle pool reconnected.

After the gate, the procedure mirrors Helferpunkte:
1. Passwords for `tcw_public`, `tcw_admin`, `tcw_waidcup` into one env file per app outside the
   repo. The `bin/run-*.sh` wrappers source it and use the Homebrew Node.
2. Unload `ch.tcw.pg-copy`, stop all three LaunchAgents, and confirm with `lsof data/ic_teams.sqlite`
   that nothing still holds the file.
3. `bin/run-pg-copy.sh`-style environment: `tsx scripts/pg-cutover.ts switch --ic data/ic_teams.sqlite`.
4. Activate the env files and start the apps. All three must show `database: "postgres"`, then run the
   page checks of the B3 deploy.

**Settled for `ic`:**
- **Restore drill:** `ops/backup/restore-drill.sh` takes its reference on live and a named restore
  point in one transaction (all app tables locked against writes for that moment) and restores to
  exactly that point, so app writes no longer show up as differences.
- **CM tool:** `tools_backfill_results.py` (CM-App repo) reads the results from the public API
  (`--tcw-url`, default `http://127.0.0.1:8092`) instead of `ic_teams.sqlite`.

**After the `ic` switch, also:**
- The `state/pg-copy.ok` stamp ages: comment out `tcw_ic_kopie` in `~/wacht/stempel.conf` on the
  t640, as for Helferpunkte.
- The t640 backup pull keeps fetching a file that never changes. Backups then come from pgBackRest
  and pg_dump.
- `scripts/migrate.ts`, `seed-waidcup-test-data.ts` and the other maintenance scripts use
  `openDatabase` and refuse the moved file, which is correct.
