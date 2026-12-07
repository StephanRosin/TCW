-- Rolls back 0005_person_email.sql. Run as tcw_migrator. Drops every imported email address;
-- persons created by the Fairgate import stay (they are ordinary rows of core.person).
BEGIN;
DROP TABLE core.person_email;
DELETE FROM public.schema_migrations WHERE name = '0005_person_email.sql';
COMMIT;
