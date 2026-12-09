-- 0018: Helfer mails go out in the language the person last used in the Helfer app (de, en, fr, it).
-- Code: packages/core/src/services/helfer/mail-texts.ts (texts), mail-worker.ts (reads it when rendering).
-- On the person, so admin-triggered mails and reminders use it too; on the pending guest for the guest and
-- recovery links, before a person exists (or before a member confirmed it was them). Default German, the
-- language of all mails before this migration.

ALTER TABLE core.person ADD COLUMN language text NOT NULL DEFAULT 'de' CHECK (language IN ('de', 'en', 'fr', 'it'));
ALTER TABLE helfer.pending_guest ADD COLUMN language text NOT NULL DEFAULT 'de' CHECK (language IN ('de', 'en', 'fr', 'it'));

-- tcw_member has column grants on core.person (0012): a member's own sign-up, cancellation or link request
-- and a redeemed guest or recovery link update the language. pending_guest is granted as a whole.
GRANT UPDATE (language) ON core.person TO tcw_member;
