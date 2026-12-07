-- 0011: reminder two days before (Phase C4b). Code: packages/core/src/services/helfer/reminders.ts.
-- One reminder per person and day, listing all of that day's shifts; the unique index makes the hourly
-- queueing job idempotent.

ALTER TABLE helfer.mail_outbox
  ADD COLUMN day date,
  DROP CONSTRAINT mail_outbox_kind_check,
  ADD CONSTRAINT mail_outbox_kind_check CHECK (kind IN (
    'signup_confirmation', 'verify_device', 'guest_verify', 'recovery', 'add_email', 'promoted', 'cancelled', 'reminder'
  )),
  ADD CONSTRAINT mail_outbox_reminder_check CHECK ((kind = 'reminder') = (day IS NOT NULL AND person_id IS NOT NULL));
CREATE UNIQUE INDEX mail_outbox_reminder_idx ON helfer.mail_outbox (person_id, day) WHERE kind = 'reminder';
