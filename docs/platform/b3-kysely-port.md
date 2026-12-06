# B3: Port of the data access to Kysely

Decision (2026-12-06, confirms D10): every query of the apps is written with Kysely. During B3 one
code path ran on SQLite and PostgreSQL. After the B4 cut-over the SQLite path was removed: the apps
and tests run on PostgreSQL only. The rules below stay, because they explain why stored formats and
orders still look like SQLite's (byte-identical results were the port's acceptance criterion).

## Building blocks

- `packages/core/src/db/kysely.ts`: `TcwDb` (`Kysely<TcwSchema>`), `openTcwDb(databaseUrl)` (an empty
  URL is an error), `openPgKysely`, `sqliteNow()` (the stored text format of timestamps).
- `packages/core/src/db/types.ts` and `products/helferpunkte/server/src/db-types.ts`: generated
  from the migrated PostgreSQL schema by `scripts/gen-db-types.ts`. Never edit by hand.
- Unqualified table names: each pool sets a `search_path` (`spielbetrieb, tournament, waidcup,
  core` for the TCW apps, `helferpunkte` for Helferpunkte).
- pg returns `bigint`/`numeric` as numbers (pool type parsers).
- `packages/core/src/db/test-db.ts`: `openTestDb()` gives a fresh PostgreSQL database cloned from
  `tcw_test_template` (`scripts/pg-test-template.ts`, run by `npm test`). Without `TCW_TEST_PG_URL`
  the tests fail instead of skipping.

## Rules for ported code

1. Every function that touches the database is `async` and takes `TcwDb` (a `Transaction` is
   assignable). Callers `await` it.
2. Results must stay byte-identical to the SQLite version. Port, don't redesign.
3. **Order:** any query whose row order reaches an output gets an explicit `orderBy` with a unique
   tiebreaker. Where the old query had none, use what SQLite returned: the rowid, i.e. `id` or
   the primary key. PostgreSQL returns heap order, which changes after the first UPDATE.
4. **NULLs in ORDER BY:** SQLite sorts NULL first ascending and last descending, PostgreSQL the
   other way round. Nullable sort columns get `(ob) => ob.asc().nullsFirst()` /
   `ob.desc().nullsLast()`.
5. **Case:** SQLite `LIKE` ignores ASCII case, PostgreSQL's does not. Write
   `sql\`lower(${col})\` like lower(pattern)` — `lower()` folds only ASCII in both (database
   locale `C`). Replace `COLLATE NOCASE` the same way.
6. **Time:** no `datetime('now')`; pass `sqliteNow()` from JS. Expressions like
   `datetime(col, '-7 days')` move to JS or get one branch per dialect with `isPostgres(db)`.
7. **Upserts:** `INSERT OR IGNORE` becomes `.onConflict((oc) => oc.columns([...]).doNothing())`.
   `INSERT OR REPLACE` becomes `doUpdateSet`, but REPLACE deletes the row first, so columns that are
   not supplied fall back to their default. Reproduce that explicitly where it matters.
   `lastInsertRowid` becomes `.returning("id")`, `.changes` becomes `Number(result.numUpdatedRows)`
   or `numDeletedRows`.
8. **Transactions:** `await db.transaction().execute(async (trx) => …)`. Inside it every statement
   uses `trx`, including helpers that are called from there. On PostgreSQL a query on `db` runs
   outside the transaction; on SQLite (one connection) it deadlocks. Never wait on network or
   timers inside a transaction: on SQLite every other handle that writes meanwhile blocks for the
   busy timeout and then fails with `SQLITE_BUSY`.
9. **PostgreSQL is strict:** no non-aggregated columns outside `GROUP BY`; conditions are boolean
   (`flag = 1`, not `flag`); `a IS b` becomes `is not distinct from`; strings in single quotes; no
   integer/text comparisons; with `SELECT DISTINCT`, every `ORDER BY` term must be in the select list.
   JS booleans are never bound (better-sqlite3 rejects them): use 0/1.
10. Keep bulk inserts below 30,000 bound parameters per statement (SQLite's limit is 32,766).
11. `sql` template tags are fine for functions without a builder method. `sql.raw` only with constants.
12. **Multi-row inserts:** a column that some rows leave out becomes NULL on SQLite (no `DEFAULT`
    inside `VALUES`) and the column default on PostgreSQL. Give every row the same columns.
13. **Constants in `CASE` and aggregates:** bound parameters can be typed as text on PostgreSQL;
    use `eb.lit(1)`.
14. **LIKE and backslash:** PostgreSQL treats `\` in a LIKE pattern as an escape, SQLite does not.
    Use `likePattern(db, pattern)` from `player-registry.ts` for user input.
15. **`LIMIT -1`** means "no limit" in SQLite and is an error in PostgreSQL. Leave out the limit.
16. **Concurrency:** the old synchronous code could not interleave inside one process; async code
    can. A look-up followed by a write must run in one transaction, and on PostgreSQL it also needs
    a lock, because READ COMMITTED does not stop a second inserter. See `upsertPlayer`: a
    transaction, plus `pg_advisory_xact_lock` on PostgreSQL. Tournament refreshes take a lock per
   tournament (`lockTournament`) for the same reason; order: tournament lock, then registry lock.
17. A function that opens its own transaction must get the root `TcwDb`, not a transaction handle.
    When it might be called inside one, branch on `db.isTransaction`.

## Order that cannot be reproduced

Where SQLite returned rows in rowid order and nothing in the data reproduces that order, the
port sorts by the primary key instead. These places are named in the code. In each one, either
only the order of a set changed (`eventIds` in the Helferpunkte admin), or the order affects
which row wins when keys collide (`resolveOpponentUrls`, backfill scans).

## Verification

- `TCW_TEST_PG_URL=… npm test` runs all tests against PostgreSQL (CI has a PostgreSQL service).
- Until the cut-over, a parity harness (`tests/parity`, removed after B4 together with the SQLite ->
  PostgreSQL copy it relied on) compared every `GET /api` route and 13 admin and Waidcup writes on
  both backends against a local copy of the live file.
- The visual baseline (`tests/visual`) runs against a fresh copy of a locally restored live dump
  (see `tests/visual/playwright.config.ts`).

The switch to PostgreSQL is recorded in `docs/platform/b4-cutover.md`.
