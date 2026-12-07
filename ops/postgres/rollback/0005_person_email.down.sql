-- Rolls back 0005_person_email.sql. Run as tcw_migrator. Drops every imported email address and
-- the import marker; persons created by the Fairgate import stay as ordinary rows of core.person.
BEGIN;
DROP TABLE core.person_email;
ALTER TABLE core.person DROP COLUMN IF EXISTS imported_at;
DELETE FROM public.schema_migrations WHERE name = '0005_person_email.sql';
COMMIT;
