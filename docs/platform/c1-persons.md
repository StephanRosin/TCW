# Personen and the Fairgate import (C1)

Central admin, tab **Personen** (permission module `persons`; `read` sees the list, `write` imports and merges).

## Data

- `core.person` is the list of club people (roster players plus imported Fairgate contacts).
- `core.person_email` (migration 0005) holds their email addresses: one address belongs to one person, a person
  may have several (after a merge). Only `tcw_admin` can read it; the public site and Waidcup cannot.
- Names in `core.person` stay readable by `tcw_reader` as before (the public site needs the roster);
  no public endpoint lists persons without a team assignment. `person.imported_at` marks persons the
  import created.
  Rollback: `ops/postgres/rollback/0005_person_email.down.sql` (drops the addresses, imported persons stay).

## Import

Fairgate contact export (`.xlsx`, columns `Kontakte` as "Last, First" and `Primäre E-Mail`; other columns are
ignored, the file is not stored or logged). Per contact:

| Result | When | Applied |
|---|---|---|
| schon bekannt | address already known, or no address and exactly one person with that name | nothing (listed in the preview) |
| E-Mail zu bestehender Person | exactly one person with that name, without an address | address added |
| neue Person | no person with that name, valid address | person + address created |
| unklar | bracketed part in the name, missing or invalid address, name twice in the file or in the database, person already has another address, name without latin letters | only what the admin picks per row: new person, or the address added to the one same-name person |

Names are compared with `playerNameKey` (order, case and accents ignored); a name without latin letters
or digits is never matched. The server recomputes the plan when
applying; the browser only sends what to do with "unklar" rows (create, or add the address). The import never deletes or renames, and running
it again with the same file creates nothing. The audit gets one row with counts (`persons.import`).

## Merge

A person created by the import (`imported_at`), without any team assignment and without a player-registry
link, can be merged into another; its addresses move, it is deleted. Roster persons are never merged away,
because their ids are referenced outside this database. Audit: `persons.merge`.

## Adding an imported member to a team

"Spieler hinzufügen" with the name of an imported member (or a MyTennis id plus that name) takes over that
person instead of creating a second one, and links it to the player registry like an edited player
(Klassierung, profile). It takes the same lock as the import. Two unlinked persons with the same name are
refused with a hint to merge them first. Same-name people (e.g. parent and child) are one person to this
rule: add the second one with a different spelling or merge/split by hand.
