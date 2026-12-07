-- Rolls back 0008_helfer_identity.sql. Run as tcw_migrator. Drops all tokens (links in sent mails stop
-- working), verified devices (members must verify again), counters and the identity audit.
BEGIN;
DROP TABLE helfer.identity_audit, helfer.throttle, helfer.device_person, helfer.device, helfer.member_token;
DELETE FROM public.schema_migrations WHERE name = '0008_helfer_identity.sql';
COMMIT;
