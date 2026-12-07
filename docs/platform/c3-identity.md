# C3: Identity without login (Helfer)

Members and guests have no password. C3a (migration 0007) made addresses shareable (families) and added
`person.kind` and `person.active`. C3b (migration 0008, `packages/core/src/services/helfer/identity.ts`)
adds the links, devices and limits. Guest sign-up and name-match recovery follow in C3c; mail sending in
C4, routes, cookies and Turnstile in C5. Functions here return **mail intents**, they send nothing.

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
  with a foreign or no address: C4 uses the person's own).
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
- **Devices**: `requestDeviceVerification` only to an address the person holds (same limits as sign-up); `verifyDevice` links the
  person to the device (new cookie value when there is none) and marks the address as confirmed.
  "Dieses Gerät vergessen" deletes the device. A merge moves device links.
- **Cleanup**: the admin's daily job (`purgeIdentity`) removes expired links and devices and counters older
  than two days.

Rollback: `ops/postgres/rollback/0008_helfer_identity.down.sql` (all links and devices go).
