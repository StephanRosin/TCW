-- Rolls back 0006_helfer.sql. Run as tcw_migrator. Drops the whole helfer schema with every event,
-- shift and registration in it; core.person and the teams are untouched.
BEGIN;
DROP SCHEMA helfer CASCADE;
DELETE FROM public.schema_migrations WHERE name = '0006_helfer.sql';
COMMIT;
