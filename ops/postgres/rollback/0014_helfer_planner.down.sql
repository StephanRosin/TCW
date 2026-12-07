-- Rolls back 0014_helfer_planner.sql. Run as tcw_migrator in database tcw. Drafts and queued assignment
-- mails go; published assignments (shift_id/task_id) stay.
BEGIN;
DELETE FROM helfer.mail_outbox WHERE kind IN ('assignment', 'assignment_change');
ALTER TABLE helfer.mail_outbox
  DROP CONSTRAINT mail_outbox_kind_check,
  ADD CONSTRAINT mail_outbox_kind_check CHECK (kind IN (
    'signup_confirmation', 'verify_device', 'guest_verify', 'recovery', 'add_email', 'promoted', 'cancelled', 'reminder'
  ));
ALTER TABLE helfer.registration DROP COLUMN planned_task_id, DROP COLUMN planned_shift_id;
DELETE FROM public.schema_migrations WHERE name = '0014_helfer_planner.sql';
COMMIT;
