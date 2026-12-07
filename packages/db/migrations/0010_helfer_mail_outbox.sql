-- 0010: mail outbox for the Helfer app (Phase C4a). Code: packages/core/src/services/helfer/outbox.ts
-- (enqueue, in the transaction of the change) and mail-worker.ts (render, mint links, send, retry).
--
-- No token and no body is stored: the worker mints the links and renders the text when it sends.
-- `send_by` is the deadline: a row not sent by then is dropped, so switching mail on later never sends
-- an old backlog. Sent and dropped rows are purged after 30 days.

CREATE TABLE helfer.mail_outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN (
    'signup_confirmation', 'verify_device', 'guest_verify', 'recovery', 'add_email', 'promoted', 'cancelled'
  )),
  -- Link mails: the address the link goes to. Registration mails: NULL, resolved when sending.
  to_email text,
  person_id integer REFERENCES core.person (id) ON DELETE CASCADE,
  registration_id integer REFERENCES helfer.registration (id) ON DELETE CASCADE,
  pending_id integer REFERENCES helfer.pending_guest (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  send_by timestamptz NOT NULL,
  next_attempt_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  -- Provider status code or a short reason, never a response body (no personal data).
  last_status text,
  sent_at timestamptz,
  dropped_at timestamptz
);
CREATE INDEX mail_outbox_due_idx ON helfer.mail_outbox (next_attempt_at) WHERE sent_at IS NULL AND dropped_at IS NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON helfer.mail_outbox TO tcw_admin;
