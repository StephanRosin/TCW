# B3: Port of the data access to Kysely

Decision (2026-12-06, confirms D10): every query of the apps is written with Kysely. One code path
runs on both dialects: SQLite (`better-sqlite3`, today's production) and PostgreSQL (`pg`, from the
B4 switch). The SQLite path stays for one release as the rollback.

## Building blocks

- `packages/core/src/db/kysely.ts`: `TcwDb` (`Kysely<TcwSchema>`), `openTcwDb({ databaseUrl, filePath,
  readonly })`, `openPgKysely`, `sqliteKysely`, `isPostgres(db)`, `sqliteNow()`.
- `packages/core/src/db/types.ts` and `products/helferpunkte/server/src/db-types.ts`: generated
  from the migrated PostgreSQL schema by `scripts/gen-db-types.ts`. Never edit by hand.
- Unqualified table names: each pool sets a `search_path` (`spielbetrieb, tournament, waidcup,
  core` for the TCW apps, `helferpunkte` for Helferpunkte); SQLite has no schemas.
- pg returns `bigint`/`numeric` as numbers (pool type parsers), like SQLite.
- `packages/core/src/db/test-db.ts`: `openTestDb()` gives a fresh in-memory SQLite, or with
  `TCW_TEST_PG_URL` a fresh PostgreSQL database cloned from `tcw_test_template`
  (`scripts/pg-test-template.ts`). Every DB test runs in both modes.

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
   uses `trx`, including helpers that are called from there. Anything run on `db` would run outside
   the transaction.
9. **PostgreSQL is strict:** no non-aggregated columns outside `GROUP BY`; conditions are boolean
   (`flag = 1`, not `flag`); `a IS b` becomes `is not distinct from`; strings in single quotes; no
   integer/text comparisons; with `SELECT DISTINCT`, every `ORDER BY` term must be in the select list.
   JS booleans are never bound (better-sqlite3 rejects them): use 0/1.
10. Keep bulk inserts below 30,000 bound parameters per statement (SQLite's limit is 32,766).
11. `sql` template tags are fine for functions without a builder method. `sql.raw` only with constants.
