-- Rolls back 0009_helfer_guests.sql. Run as tcw_migrator. Pending guest sign-ups and their guest and
-- recovery links go; guests already created stay persons.
BEGIN;
DELETE FROM helfer.member_token WHERE purpose IN ('guest_verify', 'recovery');
ALTER TABLE helfer.member_token
  DROP CONSTRAINT member_token_pending_check,
  DROP CONSTRAINT member_token_person_check,
  DROP CONSTRAINT member_token_purpose_check,
  ADD CONSTRAINT member_token_purpose_check CHECK (purpose IN ('verify_device', 'manage', 'not_me', 'add_email')),
  DROP COLUMN pending_id,
  ALTER COLUMN person_id SET NOT NULL;
DROP TABLE helfer.pending_guest;
DELETE FROM public.schema_migrations WHERE name = '0009_helfer_guests.sql';
COMMIT;
