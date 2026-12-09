# C3: Identity without login (Helfer)

Members and guests have no password. C3a (migration 0007) made addresses shareable (families) and added
`person.kind` and `person.active`. C3b (migration 0008, `packages/core/src/services/helfer/identity.ts`)
adds the links, devices and limits. Guest sign-up and name-match recovery (C3c) are in `guests.ts`, see below.
Routes, cookies and Turnstile come in C5. Functions here queue their mails in the outbox and send nothing;
the links are minted when the mail goes out (`docs/platform/c4-mail.md`).

## Tables (schema `helfer`, only `tcw_admin` for now)

| Table | Holds |
|---|---|
| `member_token` | sha256 of each link token, purpose (`verify_device`, `manage`, `not_me`, `add_email`), person, registration, expiry, `used_at` |
| `device`, `device_person` | sha256 of the device cookie, 12 months; which persons a device knows (a family on one device) |
| `throttle` | fixed-window counters for the limits |
| `identity_audit` | "Das war ich nicht", device verifications; append-only |

## Rules

- **Lookup** (`lookupByEmail`): active persons holding the address (lowercased, trimmed), shown as
  "Vorname N." (names are stored "Vorname Nachname", checked on live data 07.12.2026). 30 lookups per IP
  and hour. Accepted risk from the brief: the answer shows whether an address is known.
- **Sign-up** (`signUpMember`): verified when the device knows the chosen person; otherwise the person
  must hold the typed address (checked on the server, the chosen id is never trusted alone). Limits per
  day: 20 attempts per IP, counted always; 5 per address and 5 per person, counted only once the address
  is that person's, so wrong guesses cannot lock a person out. Registration and its two links are created
  in one transaction. The confirmation mail goes only to an address of that person (a verified device
  with a foreign or no address: the person's own, see the C4 doc).
- **Links**: `manage` (reusable) and `not_me` (single use) live until 30 days after the event's last day;
  `verify_device` 24 h, single use. `inspectToken` is read-only (for the GET page); redeeming is one
  conditional `UPDATE … RETURNING`, so two parallel POSTs cannot both win (tested).
- **"Das war ich nicht"** (`notMe`): cancels as `system`, also after the member cutoff (transition
  `registered → cancelled` for `system`, C3b), until the shift starts; later it only writes the audit
  row and the admin settles the outcome.
- **Lock order**: `notMe` and `verifyDevice` lock the token's person before the token row, as a merge
  does (otherwise deadlock, tested).
- **Cancelling** (`cancelAsMember`): only from a device that knows the person, or with that person's
  management link.
- **Mail cap**: every member sign-up (per day in collect mode) and cancellation counts against 30 mails per
  person and day (`LIMITS.mailsPerPersonDay`), also from a verified device, so sign-up/cancel loops cannot
  drain the Brevo quota. Over the cap a sign-up is refused (`TOO_MANY`); a cancellation still goes through,
  without its mail.
- **Devices**: `requestDeviceVerification` only to an address the person holds (same limits as sign-up); `verifyDevice` links the
  person to the device (new cookie value when there is none) and marks the address as confirmed.
  "Dieses Gerät vergessen" deletes the device. A merge moves device links.
- **Cleanup**: the admin's daily job (`purgeIdentity`) removes expired links and devices and counters older
  than two days.

Rollback: `ops/postgres/rollback/0008_helfer_identity.down.sql` (all links and devices go).

## Guests and recovery (C3c, migration 0009)

`packages/core/src/services/helfer/guests.ts`. Table `pending_guest`: the sign-up intent of the guest
form (name, typed address, shift or day as JSON, and since migration 0018 the app language of the browser
holding the handle, for the guest and recovery mails). It holds **no capacity**, lives 24 h and is removed by
the daily job. `member_token` gains the purposes `guest_verify` (no person yet) and `recovery`, both
pointing to the pending row.

- **Guest form** (`startGuest`): only for unknown addresses (a known address belongs to the normal
  sign-up). 20 per IP and day. The browser gets a random handle; the mail gets a different token, so
  neither replaces the other.
- **Name match**: `personNameKey` (shared/names): case, spaces, hyphens and accents do not count,
  ä/ö/ü/ß = ae/oe/ue/ss, word order counts, no fuzzy matching. Matches only active members with an
  address. The answer lists the addresses masked (`f•••@•••.ch`, sorted; the choice is the index),
  never how many persons. Without a match the guest link goes out at once.
- **"Nein, ich bin Gast"** (`sendGuestLink`): link to the typed address, 3 per address and day.
  `verifyGuest` creates the guest (`kind = guest`, address `guest`, confirmed), verifies the device and
  signs up. Two pending rows with the same name and address make one guest (lock per address); an
  active person (also a member imported meanwhile) with that name and address is reused. An unknown or
  hidden shift or day is refused in the form.
- **"Ja, Link an diese Adresse"** (`requestRecovery`): link to the **stored** address only; 3 per target
  person, 10 per IP and 50 in total per day, own counters (burning them blocks no normal sign-up); audit row.
  `recover` verifies the device for the member, confirms the stored address, signs up and returns the
  typed address for "Diese Adresse künftig auch erkennen?".
- **Extra address** (`requestAddEmail`, `confirmAddEmail`): only from a device verified for the person,
  link to the new address, stored as `user_added`; 3 per person and day.
- **Two transactions**: person and device first, then the sign-up (as `signUpMember`). A full shift puts
  the person on the reserve list; started, closed or overlapping returns `{ error }` and person and device
  stay.
- Lock order: persons (shared), address lock, pending row, token; recovery: person, pending, token. A
  person merged away meanwhile gives null.

A guest who later appears in Fairgate is merged into the member in the persons tab (guests may be merged
away since C7d); registrations, their links and queued mails move along.

Rollback: `ops/postgres/rollback/0009_helfer_guests.down.sql` (pending sign-ups and their links go,
created guests stay).
