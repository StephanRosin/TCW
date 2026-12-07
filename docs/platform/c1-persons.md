# Personen and the Fairgate import (C1)

Central admin, tab **Personen** (permission module `persons`; `read` sees the list, `write` imports and merges).

## Data

- `core.person` is the list of club people (roster players plus imported Fairgate contacts).
- `core.person_email` (migration 0005) holds their email addresses: one address belongs to one person, a person
  may have several (after a merge). Only `tcw_admin` can read it; the public site and Waidcup cannot.
  Rollback: `ops/postgres/rollback/0005_person_email.down.sql` (drops the addresses, imported persons stay).

## Import

Fairgate contact export (`.xlsx`, columns `Kontakte` as "Last, First" and `Primäre E-Mail`; other columns are
ignored, the file is not stored or logged). Per contact:

| Result | When | Applied |
|---|---|---|
| schon bekannt | address already known, or no address and exactly one person with that name | nothing |
| E-Mail zu bestehender Person | exactly one person with that name, without an address | address added |
| neue Person | no person with that name, valid address | person + address created |
| unklar | bracketed part in the name, missing or invalid address, name twice in the file or in the database, person already has another address | only when ticked: new person |

Names are compared with `playerNameKey` (order, case and accents ignored). The server recomputes the plan when
applying; the browser only says which "unklar" rows to create. The import never deletes or renames, and running
it again with the same file creates nothing. The audit gets one row with counts (`persons.import`).

## Merge

A person without any team assignment and without a player-registry link (in practice: one created by the
import) can be merged into another; its addresses move, it is deleted. Roster persons are never merged away,
because their ids are referenced outside this database. Audit: `persons.merge`.
