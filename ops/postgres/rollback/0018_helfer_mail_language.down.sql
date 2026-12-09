-- Rolls back 0018_helfer_mail_language.sql. Run as tcw_migrator in database tcw. Mails go out in German again.
BEGIN;
ALTER TABLE helfer.pending_guest DROP COLUMN language;
ALTER TABLE core.person DROP COLUMN language;
DELETE FROM public.schema_migrations WHERE name = '0018_helfer_mail_language.sql';
COMMIT;
