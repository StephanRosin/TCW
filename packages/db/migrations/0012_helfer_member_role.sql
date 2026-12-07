-- 0012: grants of the Helfer member app's login tcw_member (Phase C5). Narrow on purpose: it reads
-- events and persons, writes only what a member's own actions need, and sees no admin tables.
-- Row locks (SELECT … FOR UPDATE) need UPDATE on at least one column: where the app only locks a row,
-- the grant is on `id`, which foreign keys reference, so changing it fails.

GRANT USAGE ON SCHEMA core, helfer TO tcw_member;

-- Persons: guests are created here; confirmed addresses and extra addresses are written.
GRANT SELECT ON core.person, core.person_email, core.team, core.team_assignment, core.season TO tcw_member;
GRANT INSERT (name, kind) ON core.person TO tcw_member;
GRANT UPDATE (id) ON core.person TO tcw_member;
GRANT INSERT (person_id, email, source, verified_at) ON core.person_email TO tcw_member;
GRANT UPDATE (verified_at) ON core.person_email TO tcw_member;

-- Event plan: read only (capacity rows are locked during a sign-up).
GRANT SELECT ON helfer.event, helfer.event_day, helfer.shift, helfer.task, helfer.shift_task_need, helfer.availability_window TO tcw_member;
GRANT UPDATE (id) ON helfer.event_day, helfer.shift TO tcw_member;

-- A member's own actions.
GRANT SELECT, INSERT, UPDATE ON helfer.registration TO tcw_member;
GRANT SELECT, INSERT ON helfer.registration_window TO tcw_member;
GRANT INSERT ON helfer.registration_history, helfer.identity_audit TO tcw_member;
GRANT SELECT, INSERT, UPDATE ON helfer.member_token, helfer.device_person, helfer.throttle, helfer.pending_guest TO tcw_member;
-- DELETE only for "Dieses Gerät vergessen" (its person links go by CASCADE); cleanup runs in the admin.
GRANT SELECT, INSERT, UPDATE, DELETE ON helfer.device TO tcw_member;
-- Mails are only queued here; the admin process sends them.
GRANT INSERT ON helfer.mail_outbox TO tcw_member;

-- Identity columns need no sequence grant; the cleanup of tokens, counters and pending guests is the admin's.
