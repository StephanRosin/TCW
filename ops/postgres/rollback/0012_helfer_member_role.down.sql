-- Rolls back 0012_helfer_member_role.sql. Run as tcw_migrator. The login itself stays (roles.sql).
BEGIN;
REVOKE ALL ON ALL TABLES IN SCHEMA core, helfer FROM tcw_member;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA core, helfer FROM tcw_member;
REVOKE USAGE ON SCHEMA core, helfer FROM tcw_member;
DELETE FROM public.schema_migrations WHERE name = '0012_helfer_member_role.sql';
COMMIT;
