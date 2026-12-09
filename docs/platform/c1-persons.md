# Personen and the Fairgate import (C1)

Central admin, tab **Personen** (permission module `persons`; `read` sees the list, `write` imports and merges).

## Data

- `core.person` is the list of club people (roster players plus imported Fairgate contacts).
- `core.person_email` (migrations 0005, 0007) holds their email addresses, stored lowercased and trimmed.
  A person may have several addresses, and an address may belong to several persons (families share one in
  Fairgate; decided 07.12.2026, an edge case). `source` (`fairgate`, `user_added`, `guest`) and `verified_at`
  are there for the Helfer identity (C3). Only `tcw_admin` can read it; the public site and Waidcup cannot.
- `core.person.kind` is `member` or `guest` (guests never count for a team); `active` = false for members
  who left Fairgate (deactivated, never deleted).
- Names in `core.person` stay readable by `tcw_reader` as before (the public site needs the roster);
  no public endpoint lists persons without a team assignment. `person.imported_at` marks persons the
  import created.
- `core.person.language` (migration 0018) is the language the person last used in the Helfer app (`de`,
  `en`, `fr`, `it`; default `de`); Helfer mails go out in it (C4).
  Rollback: `ops/postgres/rollback/0007_person_kind_shared_email.down.sql` (fails while an address has
  several owners), then `0005_person_email.down.sql` (drops the addresses, imported persons stay).

## Import

Fairgate contact export (`.xlsx`, columns `Kontakte` as "Last, First" and `Primäre E-Mail`; other columns are
ignored, the file is not stored or logged). Per contact:

| Result | When | Applied |
|---|---|---|
| schon bekannt | address held by a person with that name; address known and nobody has that name (merged or renamed); or no address and exactly one person with that name | nothing (listed in the preview) |
| E-Mail zu bestehender Person | exactly one person with that name, without an address | address added |
| neue Person | no person with that name, valid address | person + address created |
| unklar | address already held by someone else while a person with the contact's name exists (family member or namesake), bracketed part in the name, missing or invalid address, name twice in the file or in the database, person already has another address, name without latin letters | only what the admin picks per row: new person, or the address added to the one same-name person |

Names are compared with `playerNameKey` (order, case and accents ignored); a name without latin letters
or digits is never matched. The server recomputes the plan when
applying; the browser only sends what to do with "unklar" rows (create, or add the address). The import never deletes or renames, and running
it again with the same file creates nothing. The audit gets one row with counts (`persons.import`).

## Merge

A person created by the import (`imported_at`) or a guest (C3), without any team assignment and without a
player-registry link, can be merged into another (a member merged into a guest record makes the survivor a
member); its addresses move (one both have is kept once), it is deleted. Helper
registrations, tokens and queued mails move along (C7d, `helfer/merge.ts`); where both hold the same place
the better status wins (see `docs/platform/c7-helfer-admin.md`). Roster persons are never merged away,
because their ids are referenced outside this database. Audit: `persons.merge`.

## Adding an imported member to a team

"Spieler hinzufügen" with the name of an imported member (or a MyTennis id plus that name) takes over that
person instead of creating a second one, and links it to the player registry like an edited player
(Klassierung, profile). It takes the same lock as the import. Two unlinked persons with the same name are
refused with a hint to merge them first. Same-name people (e.g. parent and child) are one person to this
rule: add the second one with a different spelling or merge/split by hand.
