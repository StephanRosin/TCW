-- Rolls back 0011_helfer_reminder.sql. Run as tcw_migrator. Queued and sent reminders go.
BEGIN;
DELETE FROM helfer.mail_outbox WHERE kind = 'reminder';
DROP INDEX helfer.mail_outbox_reminder_idx;
ALTER TABLE helfer.mail_outbox
  DROP CONSTRAINT mail_outbox_reminder_check,
  DROP CONSTRAINT mail_outbox_kind_check,
  ADD CONSTRAINT mail_outbox_kind_check CHECK (kind IN (
    'signup_confirmation', 'verify_device', 'guest_verify', 'recovery', 'add_email', 'promoted', 'cancelled'
  )),
  DROP COLUMN day;
DELETE FROM public.schema_migrations WHERE name = '0011_helfer_reminder.sql';
COMMIT;
