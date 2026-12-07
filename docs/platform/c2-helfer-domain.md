# C2: Helfer domain

Schema `helfer` (migration `0006_helfer.sql`) and the rules for registrations, in
`packages/core/src/services/helfer`. No routes, mail, identity or UI yet: those are C3–C7. Nothing
from the 2026 Helferpunkte data is migrated in this phase (D8 comes with the Helferpunkte switch).

## Tables

| Table | Holds |
|---|---|
| `event` | season, name, points (half steps), mode `direct`/`collect`, visibility, cancellation cutoff in hours (default 48), `signups_close_at` |
| `event_day` | the event's dates; `need` = helpers wanted (collect mode, NULL = sum of the shifts' `min`) |
| `shift` | label, start and end (same day), `min`, `max` |
| `task`, `shift_task_need` | task catalogue (Bar, Grill …) and how many per shift |
| `availability_window` | collect mode: windows per day (Vormittag 09–13 …) |
| `registration` | person, event, day, shift (NULL in collect mode until assigned), task, whole day, status, `verified`, `waitlisted_at`, note, sign-up address |
| `registration_window` | the windows a collect-mode registration reported |
| `registration_history` | every status change with actor (`member`/`admin`/`system`), admin id, shift, task; append-only for the app |

Only `tcw_admin` can reach the schema. The member app gets its own narrow role in C5.
`registration.person_id` is `ON DELETE RESTRICT`: a person with registrations cannot be deleted,
and `mergePersons` refuses them until C7 moves registrations with the "better status wins" rule.

## Status transitions

Single source: `TRANSITIONS` in `transitions.ts`, enforced by `changeStatus`.

| From → to | registered | waitlisted | cancelled | completed | not_needed | no_show |
|---|---|---|---|---|---|---|
| registered | | – | member¹, admin | admin | admin | admin |
| waitlisted | system², admin | | member, admin, system | – | – | – |
| cancelled | admin | – | | – | – | – |
| completed | admin³ | – | – | | admin³ | admin³ |
| not_needed | admin³ | – | – | admin³ | | admin³ |
| no_show | admin³ | – | – | admin³ | admin³ | |

1. Only until the event's cutoff before the shift starts (collect mode without a shift: before the day starts).
2. Automatic promotion, only until 24 hours before the shift (or day) starts.
3. Any helper admin may correct an outcome; the history records who (decided 07.12.2026).

Nothing moves back onto the reserve list, and **reserve entries never earn points** (decided
07.12.2026: the reserve must not be a way to collect points): no transition leads from `waitlisted` to
an outcome, only a real promotion to `registered` (and work done) counts. Reserve entries end
with their day: the admin's background job (`closeEndedWaitlists`, daily) sets them to `cancelled`
(actor system, no mail) after Europe/Zurich midnight.

## Capacity, reserve list, overlap

- **Direct mode:** a newcomer gets a place while `registered` + outcomes in the shift < `max` **and**
  nobody is on its reserve list (no queue jumping, also inside 24 h when promotion is manual);
  otherwise the sign-up becomes `waitlisted` with `waitlisted_at = now`.
- **Collect mode:** the same against the day's need; members pick "Ganzer Tag" or one or more
  windows, never both, and one registration per person and day. A day with neither need nor shifts
  is not planned yet and takes everyone.
- **Hidden events** (`visible = false`) take no sign-ups. Members can sign up until the shift (or
  the day, in collect mode) starts, unless the admin closed sign-up.
- **Closing sign-up** (`signups_close_at`): "jetzt schliessen" sets it to now; for the Waidcup it is
  usually 48 h before the first day, when the plan and shifts are fixed. After it, no sign-ups (also
  none to the reserve) and no automatic promotion; admins still promote by hand. Cancelling keeps its
  own cutoff.
- **Admin promotion and reinstating** (`waitlisted`/`cancelled` → `registered`) check capacity under
  the same lock; going over is allowed after a warning in the admin UI (`overCapacity: true`). Reinstating also
  checks overlap.
- **Promotion:** a freed place (cancellation) or a raised `max`/need (`promoteWaitlisted`) goes to
  the oldest reserve entries of the same shift (direct) or day (collect). The functions return the
  promoted ids; C4 sends the "nachgerückt" mail.
- **Overlap (direct):** a person cannot hold two overlapping shifts on the same date; back-to-back
  (09–13, 13–17) is fine. A reserve entry counts, since it may turn into a place. In practice the club
  plans no overlapping shifts, so this is a safety net.
- **Urgent:** `urgentEventIds` lists events with a shift (direct) or a day (collect) below its minimum
  that starts within 6 weeks.

## Locking

One order everywhere, so no two transactions wait on each other in a circle:

1. persons advisory lock, **shared** (sign-ups run side by side, never during a Fairgate import or a
   merge, which take it exclusively);
2. the person row (one person cannot take two overlapping shifts in parallel);
3. the capacity row: the shift (direct) or the day (collect);
4. the registration row (status changes only take 3 and 4).

Tests: 8 parallel sign-ups for one free place give exactly one `registered`; one person signing up
for two overlapping shifts in parallel gets one.

## Time

Dates and times are Europe/Zurich wall time (`date`, `time`). Instants are computed in SQL with
`AT TIME ZONE 'Europe/Zurich'`, and "24 hours before" is `interval '24 hours'`. `now` is a
parameter of every service function. `date` columns come back as `YYYY-MM-DD` strings (parser in
`kysely.ts`), not as a `Date` at local midnight. Tests cover the 2027 switches (28 March, 31 October):
automatic promotion for a 10:00 shift stops exactly 24 real hours before its true start, and the
member cutoff lies exactly 48 real hours before. With the database session in UTC, `'1 day'` and
`'24 hours'` behave the same, so no test can tell them apart; the code uses `'24 hours'` so a
Europe/Zurich session would not change the result.

## Points

Computed when read (`earnedPoints`, `teamTotals`), not stored: a person earns an event's points
once if any registration for it is `completed` or `not_needed`. They count for the person's
Hauptteam (`is_primary`) in the event's season, or for no team. A Hauptteam change during the season
moves all of that season's points to the new team (decided 07.12.2026). Guests have no team assignment and so
never count. Because nothing is stored, a later merge or correction shows up at once.

## Open questions

- `changeStatus` picks the lock scope (shift or day) from an unlocked read. Harmless while nothing moves
  registrations between shifts; C7 (planner) must re-check the scope after locking.
- `core.person_email.email` is the primary key, so one address belongs to one person. The brief wants
  shared family addresses plus `source` and `verified_at`. Needs a migration in C3 (identity).
- `core.person` has no `kind` (member/guest) and no active flag yet; C3.
- Reserve entries that remain after the event are not closed by a job yet; the admin (C7) excludes them
  from bulk confirmation.
