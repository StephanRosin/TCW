-- Rolls back 0004_admin_auth.sql. Run as tcw_migrator. Drops every admin account, passkey, session
-- and the audit log: only before anyone relies on the new admin login (until B7 goes live).
BEGIN;
DROP SCHEMA auth CASCADE;
DELETE FROM public.schema_migrations WHERE name = '0004_admin_auth.sql';
COMMIT;
