-- Cluster-wide roles of the TCW platform. Idempotent; passwords are set outside the repo
-- (ops/postgres/init/10-tcw.sh reads them from the env file on the box).
--
--   tcw_migrator  owns all schemas, applies migrations
--   tcw_reader    group: SELECT on all TCW schemas
--   tcw_writer    group: SELECT/INSERT/UPDATE/DELETE on all TCW schemas (no TRUNCATE)
--   tcw_shadow    retired: login of the SQLite -> PostgreSQL shadow copy until B4; kept because
--                 migrations 0001/0002 grant to it, but NOLOGIN and no group
--   tcw_public    login of the public Spielbetrieb server (member of tcw_reader)
--   tcw_admin     login of the Spielbetrieb admin server and its jobs (member of tcw_writer)
--   tcw_waidcup   login of the Waidcup server: payments and check-in (member of tcw_writer)
--   tcw_helfer    login of the Helferpunkte server (schema helferpunkte only, migration 0002)
--   tcw_member    login of the Helfer member app (helfer.sterostxc.ch): narrow grants, migration 0012
--
-- New logins get no password here: they cannot log in until one is set on the box (B4).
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
    CREATE ROLE tcw_shadow NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tcw_public') THEN
    CREATE ROLE tcw_public LOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tcw_admin') THEN
    CREATE ROLE tcw_admin LOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tcw_waidcup') THEN
    CREATE ROLE tcw_waidcup LOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tcw_helfer') THEN
    CREATE ROLE tcw_helfer LOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tcw_member') THEN
    CREATE ROLE tcw_member LOGIN;
  END IF;
END
$$;

ALTER ROLE tcw_shadow NOLOGIN;
REVOKE tcw_writer FROM tcw_shadow;
GRANT tcw_writer TO tcw_admin, tcw_waidcup;
-- Helferpunkte is a separate app: no access to the TCW schemas (it was a member before B4).
REVOKE tcw_writer FROM tcw_helfer;
GRANT tcw_reader TO tcw_public;
