-- 0005: email addresses of club people (Phase C1, Fairgate import).
--
-- A table of its own instead of a column on core.person: core hands every new table to tcw_reader
-- and tcw_writer by default (public site, Waidcup), and addresses are personal data only the
-- central admin needs. So everything is revoked again and only tcw_admin gets rights.
-- A person can have several addresses (after a merge); an address belongs to one person.
--
-- person.imported_at marks persons created by the import: only those may be merged away, because
-- roster ids are referenced outside this database (public /api/teams, Helferpunkte).
-- Note: core.person itself (names) stays readable by tcw_reader like before; no public endpoint
-- lists persons without a team assignment.

ALTER TABLE core.person ADD COLUMN imported_at timestamptz;

CREATE TABLE core.person_email (
  email text PRIMARY KEY CHECK (email = lower(btrim(email)) AND email ~ '^[^@\s]+@[^@\s]+$'),
  person_id integer NOT NULL REFERENCES core.person (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX person_email_person_idx ON core.person_email (person_id);

REVOKE ALL ON core.person_email FROM tcw_reader, tcw_writer, tcw_shadow;
GRANT SELECT, INSERT, UPDATE, DELETE ON core.person_email TO tcw_admin;
