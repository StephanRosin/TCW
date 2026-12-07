-- 0015: data protection requests (Phase C7e). Code: packages/core/src/services/helfer/privacy.ts.
-- identity_audit stays append-only for normal operation (no UPDATE), but an anonymisation must remove the
-- person's rows, which hold IP addresses.

GRANT DELETE ON helfer.identity_audit TO tcw_admin;
