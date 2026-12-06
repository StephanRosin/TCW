-- Cluster-wide roles of the TCW platform. Idempotent; passwords are set outside the repo
-- (ops/postgres/init/10-tcw.sh reads them from the env file on the box).
--
--   tcw_migrator  owns all schemas, applies migrations
--   tcw_reader    group: SELECT on all TCW schemas
--   tcw_writer    group: SELECT/INSERT/UPDATE/DELETE/TRUNCATE on all TCW schemas
--   tcw_shadow    login of the nightly SQLite -> PostgreSQL shadow copy (member of tcw_writer)
--
-- Per-app logins (public, admin, waidcup, helfer) follow with the port to PostgreSQL (B3).
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tcw_migrator') THEN
    CREATE ROLE tcw_migrator LOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tcw_reader') THEN
    CREATE ROLE tcw_reader NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tcw_writer') THEN
    CREATE ROLE tcw_writer NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tcw_shadow') THEN
    CREATE ROLE tcw_shadow LOGIN;
  END IF;
END
$$;

GRANT tcw_writer TO tcw_shadow;
