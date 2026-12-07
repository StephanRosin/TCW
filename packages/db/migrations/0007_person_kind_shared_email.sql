-- 0007: person kind and active flag, shared email addresses (Phase C3a).
--
-- Families share one address in Fairgate, so an address may now belong to several persons: the key is
-- (person, address) instead of the address alone. Addresses stay stored lowercased and trimmed (check
-- from 0005), so the lookup by address is a plain equality on the index. `source` says where an address
-- came from (Fairgate imports never delete `user_added` ones), `verified_at` when its owner confirmed it.
-- Guests (kind = 'guest') never count for a team; members who leave Fairgate are deactivated, not deleted.

ALTER TABLE core.person
  ADD COLUMN kind text NOT NULL DEFAULT 'member' CHECK (kind IN ('member', 'guest')),
  ADD COLUMN active boolean NOT NULL DEFAULT true;

ALTER TABLE core.person_email DROP CONSTRAINT person_email_pkey;
ALTER TABLE core.person_email ADD PRIMARY KEY (person_id, email);
-- The old person index is covered by the new primary key; the lookup goes by address.
DROP INDEX core.person_email_person_idx;
CREATE INDEX person_email_email_idx ON core.person_email (email);
ALTER TABLE core.person_email
  ADD COLUMN source text NOT NULL DEFAULT 'fairgate' CHECK (source IN ('fairgate', 'user_added', 'guest')),
  ADD COLUMN verified_at timestamptz;
