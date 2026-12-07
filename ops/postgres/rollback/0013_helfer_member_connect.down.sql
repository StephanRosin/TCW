-- Rolls back 0013_helfer_member_connect.sql. Run as tcw_migrator in database tcw.
BEGIN;
REVOKE CONNECT ON DATABASE tcw FROM tcw_member;
DELETE FROM public.schema_migrations WHERE name = '0013_helfer_member_connect.sql';
COMMIT;
