-- Rolls back 0010_helfer_mail_outbox.sql. Run as tcw_migrator. Unsent mails are lost.
BEGIN;
DROP TABLE helfer.mail_outbox;
DELETE FROM public.schema_migrations WHERE name = '0010_helfer_mail_outbox.sql';
COMMIT;
