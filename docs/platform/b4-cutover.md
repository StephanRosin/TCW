# B4: cut-over to PostgreSQL (record)

Done on 6 Dec 2026. All apps run on PostgreSQL; there is **no way back to SQLite** any more.

| Source | Apps | Login(s) | Switched |
|---|---|---|---|
| `helfer` | Helferpunkte (TrueNAS 3108/3109) | `tcw_helfer` | 6 Dec 2026 |
| `ic` | Spielbetrieb 8092/8093, Waidcup 8096 (Mac Mini) | `tcw_public`, `tcw_admin`, `tcw_waidcup` | 6 Dec 2026 |

## How it was done

For each source: stop the nightly shadow copy and the apps, copy SQLite into PostgreSQL inside the
SQLite write lock, verify every table (row count + sha256), mark the SQLite file and `core.cutover`,
then start the apps with `DATABASE_URL`. Before stopping anything, a launchd-started instance proved
that the app login reaches the database (macOS "Local Network", see below). Downtime was about a
minute per source; every public `GET /api` route was byte-identical before and after.

The copy, the verifier, `scripts/pg-cutover.ts` with its rollback and the parity harness were removed
once the rollback was given up (before B5, whose schema changes would break them). They are in the
git history up to the merge of #12. The SQLite code path of the apps followed in the next PR.

## What stays

- **`core.cutover`** (migration 0002) lists both sources. Writing apps refuse to start on PostgreSQL
  without their marker (`assertSwitchedToPostgres`); only `tcw_migrator` can change it.
- **Frozen SQLite files:** `ic_teams.sqlite` (Mac Mini) and `helfer.sqlite` (TrueNAS) carry the table
  `moved_to_postgres` and are kept as an archive only. The code no longer reads them: without
  `DATABASE_URL` an app refuses to start (`openTcwDb`, `openHelferDb`).
- **`/api/health`** on all four servers runs `select 1`, reports `database: "postgres"` and
  answers 503 with `ok: false` when the database does not answer.
- **`tcw_shadow`** is `NOLOGIN` and no longer in `tcw_writer` (`packages/db/sql/roles.sql`); it only
  exists because migrations 0001/0002 grant to it.
- **Restore drill** (`ops/backup/restore-drill.sh`) compares at a named restore point taken together
  with the reference, so app writes do not cause false differences.

## Mac Mini: Node and "Local Network"

Node started by launchd reaches the LAN only if macOS "Local Network" allows that exact binary
(stored per path and build in `/Library/Preferences/com.apple.networkextension.plist`). The Homebrew
`/opt/homebrew/opt/node@22/bin/node` is allowed; `~/.local/node22` is not. The `bin/run-*.sh`
wrappers (Mac Mini only, not in the repo) therefore put the Homebrew Node first and source
`~/.config/tcw-ic-<app>.env` for `DATABASE_URL`. `node@22` is pinned with `brew pin`: a new build
needs the permission again (a click on the Mac Mini screen), and until then `/api/health` answers 503.
