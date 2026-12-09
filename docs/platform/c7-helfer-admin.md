# C7 – Helfer admin

Admin tab "Helfer" (module `helfer`): "Anlässe" manages events, "Schichtplaner" is C6.

## C7a – events, days, shifts, windows

Code: `packages/core/src/services/helfer/events.ts`; routes in `products/admin/server/src/routes/helfer-api.ts`;
screen `products/admin/web/src/features/HelferEvents.tsx`.

| Route | Level | |
|---|---|---|
| `GET /api/helfer/events?season` | read | events with days, shifts (taken, reserve, has needs) and windows (reported) |
| `POST /api/helfer/events` | write | create or change (with `id`); audited |
| `DELETE /api/helfer/events/:id` | write | only without registrations |
| `POST /api/helfer/days`, `DELETE /api/helfer/days/:id` | write | |
| `POST /api/helfer/shifts`, `DELETE /api/helfer/shifts/:id` | write | |
| `POST /api/helfer/windows`, `DELETE /api/helfer/windows/:id` | write | collect mode only |

What helpers were told or hold is not rewritten; the server refuses with a reason:

- **Event mode** is fixed once anyone signed up.
- **Day date** is fixed once anyone signed up (mails and reminders name it); create a new day instead.
- **Shift time** is fixed while live registrations (registered or reserve, published or planned) are in it.
  The label can change.
- **Shift max** cannot drop below the helpers holding a place; with task needs it comes from the needs
  (planner) and cannot be edited here.
- **Collect day need** cannot drop below the helpers registered that day.
- **Window time** is fixed once a helper reported the window; such a window cannot be deleted.
- **Deletes**: events, days and shifts only without any registration (history keeps shift ids);
  otherwise hide the event (`visible`) or close sign-up.

- **Collect day capacity** (need, or the sum of shift minimums while there is none) must still hold the
  registered helpers after any day or shift change.
- **Task needs** exist only on collect shifts; a direct shift's max is set here.
- Input is checked at the route (mode, visible, sort range) and in the service (real dates in the event's
  season, no NUL in text), so bad input is a 400, not a 500.

Any change that adds capacity (shift max or a new shift in direct mode; day need, shift minimum, new or
deleted shift in collect mode) offers the free places to the reserve at once (`promoteInScope`, with its
usual mail). As everywhere, promotion only happens while sign-up is open and the shift or day is more than
24 hours away; reopening sign-up does not promote by itself (C7b brings manual promotion).

Lock order follows the member paths per mode, so admin edits do not deadlock with sign-ups: direct mode
locks the shift (a sign-up locks it, then key-shares day and event), and deletes lock shifts, then days,
then the event; collect mode locks the day, then shifts (as sign-up and planner).
`events.test.ts` races saves and a refused delete against parallel sign-ups; with the day locked first it
deadlocks every run.

Event points, label, cancel cutoff and season stay editable under live registrations. Points are read at
display time, so a change applies retroactively to everyone who helped.
"Anmeldung jetzt schliessen" sets `signups_close_at` to now; it takes effect with "Speichern".

## C7b – registrations and status changes

Code: `packages/core/src/services/helfer/manage.ts`; screen `products/admin/web/src/features/HelferRegistrations.tsx`
(below the days of an event that has registrations).

| Route | Level | |
|---|---|---|
| `GET /api/helfer/events/:id/registrations` | read | every status, with team, shift or reported time, task, note, reserve position |
| `POST /api/helfer/registrations/status` | write | `{ registrationIds (1–500), to, overCapacity? }`; audited with the ids changed |

- Every row goes through `changeStatusIn` (transition table, capacity, reserve, plan reset) in its own
  transaction, in the order given; the answer lists per row `ok` or the reason. A full shift or day comes
  back with `full: true` (only for `CapacityError`; a clash or a second sign-up on the day never), and the
  screen offers "Trotzdem eintragen" (`overCapacity`).
- Mails: an admin cancel queues the same `cancelled` mail as a member cancel, except after the day (then it
  is a correction); a manual move up from the reserve queues `promoted`, like an automatic one; places freed
  by a cancel promote the reserve as usual. Outcomes (erledigt, nicht gebraucht, nicht erschienen),
  corrections and restoring a cancellation send nothing.
- Whether to mail is decided from the status found under the lock (`StatusChangeResult.from`): when two
  changes race, the one that finds nothing to do queues nothing. The member cancel does the same.
- The reserve position is counted like promotion picks: per shift in direct mode, per day in collect mode,
  first come first served.
- Screen: filter by day and status, select rows (or all shown), then one of Erledigt, Nicht gebraucht,
  Nicht erschienen, Eintragen, Abmelden. Only selected rows that are shown are acted on, in the order shown.
  Actions that send mail ask first. Rows that failed stay selected. The list reloads when the event's counts
  change elsewhere.

Not in C7b: moving a registration to another shift, merging persons with registrations, "Einsatz bestätigt"
mails, exports and data protection requests.

## C7c – moving a helper to another shift

`moveRegistration` in `manage.ts`, route `POST /api/helfer/registrations/:id/move` `{ toShiftId, overCapacity? }`
(write, audited); in the registrations list a "Verschieben nach …" select per registered helper (direct mode).

- Direct mode only (collect: the planner) and only `registered` helpers; target must be a shift of the same event.
- Locks: person, then both shifts in id order, like a sign-up. The target must have a free place and nobody
  waiting for it, unless `overCapacity` (the screen asks "Trotzdem verschieben?"); a clash with another of the
  helper's shifts is never overridden.
- The task is cleared, history records "verschoben von <label> <time> (Schicht n)", the helper gets "Deine Einteilung" (newest
  plan mail wins, as in C6), and the old shift's reserve moves up.
- `changeStatusIn` now reads shift and day after the person lock (closes the C2 open point): every path that
  moves a registration holds the person lock, so the capacity scope cannot change before it is locked.
## C7d – merging persons with registrations

`mergePersons` (persons tab, `persons-admin.ts`) calls `moveHelferData` (`helfer/merge.ts`) under both person
row locks and the persons lock:

- Registrations move to the surviving person. Where both hold the same place (the same shift in direct
  mode, the same day in collect mode, neither cancelled), the better status wins: erledigt, nicht gebraucht,
  eingetragen, Reserve, nicht erschienen; on a tie what the helper was told wins (a published shift, then a
  planned one), then the earlier reserve place, else the surviving person's own registration. The other
  becomes `cancelled` with a history note ("Personen zusammengeführt, gilt Anmeldung n") and no mail; a place
  it held goes to the reserve as usual (with the promotion mail).
- Links tied to a registration (manage, "nicht ich") and queued mails move too; identity links (device,
  address, recovery) of the merged-away person expire with it; of two reminders for the same day
  only the surviving person's stays.
- Who may be merged away: imported persons and guests, without team and player-registry link (c1).
- Locks: the persons lock and both person rows, then the scopes of both persons' live registrations (direct
  shifts, then collect days, in id order), then the registration rows, like shift and day edits.
- Known limit: if the surviving person's reminder for a day was already sent, the other one's pending reminder
  for that day is dropped (one reminder per person and day).
- Which persons may be merged away is unchanged (C1): imported, no team, no player-registry link.

## C7e – data protection requests (revDSG)

`helfer/privacy.ts`, persons tab ("Auskunft", "Anonymisieren…"), routes `GET /api/persons/:id/data` and
`POST /api/persons/:id/anonymise` (module persons, write; both audited as `persons.export` / `persons.anonymise`).

- **Auskunft** (any person): everything the shared database holds about the person as JSON: person,
  addresses, teams, registrations with notes, typed sign-up address and points (once per event, `completed` or
  `not_needed`, as on the points page), their history, number of devices, identity audit, mails (kind and
  times; content is not stored). The Helferpunkte app has its own tables and is not included.
- **Anonymisieren** (decided by the club: anonymise, keep points): the person row and its registrations stay,
  so earned points keep counting; name becomes "Anonymisiert", the person inactive. Registrations on days not
  yet over are cancelled first (reserve moves up, without a mail to the person); then notes, typed sign-up
  addresses, addresses, devices, links, queued mails, pending guest sign-ups (by address), throttle counters
  and identity audit rows are deleted. Locks as in a merge: persons lock, then the person's shifts and days.
- Not covered: a pending guest sign-up typed with an address the person never confirmed (expires within
  24 h); identity audit rows of a person merged away earlier keep that old id.
- Persons with a team (any season) or a player-registry link are refused: their data comes from Fairgate and
  Swiss Tennis and is erased there.
- Migration 0015 grants `tcw_admin` DELETE on `helfer.identity_audit` (still no UPDATE).
- Not built, by decision: an "Einsatz bestätigt" mail. Helpers learn their Waidcup shifts from
  "Einteilung veröffentlichen" (C6b: "Deine Einteilung", later "Geänderte Einteilung"); delivery needs
  `MAIL_MODE=brevo` live.

## C7f – CSV export of an event's registrations

`registrationsCsv` in `helfer/export.ts`, route `GET /api/helfer/events/:id/registrations.csv` (helfer read,
audited as `helfer.export` because it holds addresses), link "Als CSV herunterladen" above the registrations.

- Columns: Name, E-Mail (a confirmed address first), Team, Tag, Schicht, Aufgabe, Verfügbarkeit, Status,
  Reserveplatz, Notiz; every status, in the list's order.
- Semicolons, CRLF and a UTF-8 BOM for Excel in de-CH. Every cell is quoted, so a comma or tab inside stays in
  its cell whatever separator the program picks. Cells starting (after optional whitespace) with `=`, `+`, `-`,
  `@`, their full-width forms, or a tab/CR/LF get a leading apostrophe (OWASP CSV injection), so text typed by
  members never runs as a formula.
- Read level is enough (helfer planners with read access contact helpers); the download is audited.

## C7g – adding a helper by hand

`adminAddRegistration` and `findPersons` in `manage.ts`; routes `GET /api/helfer/persons?q=` (helfer write, as only the form uses it; at
least two characters, literal match, active persons, 20 at most) and `POST /api/helfer/registrations` (write,
audited as `helfer.add`); form "Helfer eintragen" in the event detail.

- For sign-ups by phone (`registered`) and for people who helped without signing up (`completed`), until the
  member app is public and afterwards. Replaces ticking boxes in the old Helferpunkte admin (C8b).
- Direct mode: a shift; collect mode: a day ("Ganzer Tag", assigned in the planner).
- `registered` needs a free place with nobody waiting (or the confirmed override) and no clash; `completed`
  skips both. A person already live on that shift or day is refused, an inactive (anonymised) person too. No mail; history "vom Admin eingetragen".
  A full place answers 409 with `full: true` (`CapacityError`); only then the form asks "Trotzdem eintragen?".
- Locks as a sign-up: person, then shift or day.
