-- Rolls back 0007_person_kind_shared_email.sql. Run as tcw_migrator.
-- Fails on purpose while an address belongs to several persons (the old primary key forbids it):
-- remove the extra owners first, after deciding by hand who keeps the address.
BEGIN;
ALTER TABLE core.person_email DROP COLUMN source, DROP COLUMN verified_at;
DROP INDEX core.person_email_email_idx;
ALTER TABLE core.person_email DROP CONSTRAINT person_email_pkey;
ALTER TABLE core.person_email ADD PRIMARY KEY (email);
CREATE INDEX person_email_person_idx ON core.person_email (person_id);
ALTER TABLE core.person DROP COLUMN kind, DROP COLUMN active;
DELETE FROM public.schema_migrations WHERE name = '0007_person_kind_shared_email.sql';
COMMIT;
