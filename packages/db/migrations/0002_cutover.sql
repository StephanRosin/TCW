-- 0002: cut-over to PostgreSQL (Phase B4).
--
-- 1. core.cutover marks a source (ic = Spielbetrieb/Waidcup, helfer = Helferpunkte) as switched:
--    from then on the apps write here, and the SQLite -> PostgreSQL shadow copy must refuse,
--    because it starts with TRUNCATE and would wipe live data. Only the owner (tcw_migrator, run
--    by the cut-over and rollback scripts) may change it; every app role may read it.
-- 2. Helferpunkte is a separate app with its own login: tcw_helfer gets helferpunkte only, and the
--    TCW groups lose helferpunkte. Needs the login roles of packages/db/sql/roles.sql.

CREATE TABLE core.cutover (
  source text PRIMARY KEY CHECK (source IN ('ic', 'helfer')),
  switched_at timestamptz NOT NULL DEFAULT now()
);
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON core.cutover FROM tcw_writer, tcw_shadow;
GRANT SELECT ON core.cutover TO tcw_reader, tcw_writer, tcw_helfer;

-- helferpunkte: only tcw_helfer (and the shadow copy until the cut-over)
REVOKE ALL ON ALL TABLES IN SCHEMA helferpunkte FROM tcw_reader, tcw_writer;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA helferpunkte FROM tcw_reader, tcw_writer;
REVOKE USAGE ON SCHEMA helferpunkte FROM tcw_reader, tcw_writer;
ALTER DEFAULT PRIVILEGES IN SCHEMA helferpunkte REVOKE ALL ON TABLES FROM tcw_reader, tcw_writer;
ALTER DEFAULT PRIVILEGES IN SCHEMA helferpunkte REVOKE ALL ON SEQUENCES FROM tcw_writer;

GRANT USAGE ON SCHEMA helferpunkte, core TO tcw_helfer, tcw_shadow;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA helferpunkte TO tcw_helfer, tcw_shadow;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA helferpunkte TO tcw_helfer, tcw_shadow;
ALTER DEFAULT PRIVILEGES IN SCHEMA helferpunkte GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO tcw_helfer, tcw_shadow;
ALTER DEFAULT PRIVILEGES IN SCHEMA helferpunkte GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO tcw_helfer, tcw_shadow;

-- tcw_helfer is no longer a member of tcw_writer (roles.sql), so it needs CONNECT of its own.
DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO tcw_helfer', current_database());
END
$$;
