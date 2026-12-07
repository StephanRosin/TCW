-- 0014: shift planner draft and assignment mails (Phase C6b). Code: packages/core/src/services/helfer/planner.ts.
-- shift_id/task_id stay what the helper has been told; the planner writes only planned_*. "Einteilung
-- veröffentlichen" copies planned to effective for rows that differ and queues one mail each, so member
-- views, reminders and mails never see an unpublished plan.

ALTER TABLE helfer.registration
  ADD COLUMN planned_shift_id integer REFERENCES helfer.shift (id) ON DELETE RESTRICT,
  ADD COLUMN planned_task_id integer REFERENCES helfer.task (id),
  ADD CONSTRAINT registration_planned_task_check CHECK (planned_task_id IS NULL OR planned_shift_id IS NOT NULL);
CREATE INDEX registration_planned_shift_idx ON helfer.registration (planned_shift_id) WHERE planned_shift_id IS NOT NULL;

ALTER TABLE helfer.mail_outbox
  DROP CONSTRAINT mail_outbox_kind_check,
  ADD CONSTRAINT mail_outbox_kind_check CHECK (kind IN (
    'signup_confirmation', 'verify_device', 'guest_verify', 'recovery', 'add_email', 'promoted', 'cancelled', 'reminder',
    'assignment', 'assignment_change'
  ));
