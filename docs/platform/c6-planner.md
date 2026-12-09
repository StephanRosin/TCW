# C6b: shift planner (collect mode)

Code: `packages/core/src/services/helfer/planner.ts`, `tasks.ts`; routes `products/admin/server/src/routes/helfer-api.ts`
(module `helfer`); migration `0014_helfer_planner.sql`. The admin screens follow in C6c.

## Draft and published plan

`registration.shift_id`/`task_id` are what the helper has been told. The planner writes only
`planned_shift_id`/`planned_task_id`. "Einteilung veröffentlichen" (per day) copies the draft to the
published columns for every registered row that differs and queues one mail per row:

| Before | After | Mail |
|---|---|---|
| no shift | shift | `assignment`, "Deine Einteilung" |
| shift | other shift or task | `assignment_change`, "Geänderte Einteilung" |
| shift | none | `assignment_change`, "Einteilung zurückgenommen" (stays registered for the day) |

Moving people around in the draft sends nothing; publishing again without changes is a no-op. Member
views, reminders and every mail read only the published columns, so an unpublished plan never leaks.
Plan mails expire after two days in the outbox (mail off or an outage): by then the plan may have moved on.

## Rules when assigning

- Only `registered` helpers of a collect-mode day; the shift must be on the registration's day.
- Hard limits on the draft: shift `max`, and per task its need on that shift. A shift with task needs requires a task.
- Outside the reported availability (no reported window overlaps the shift; "Ganzer Tag" fits anything):
  refused with "ausserhalb der gemeldeten Zeit" until the admin repeats with `override`.
- Every assignment writes a history row with the admin id, shift and task.
- Lock order as in registrations.ts (person, day, shift); counts are taken after locking. Tested with
  two admins racing for the last task place.
- A cancelled helper frees the place; the day's reserve moves up (scope from `event.mode`, not from `shift_id`).

## Tasks

Catalogue with unique names, description, colour, active flag and order. `setShiftNeeds` replaces a
shift's needs, sets its `max` to their sum and refuses to drop below the helpers already in the shift;
when that lowers the shift's `min`, the day's capacity must still hold its helpers (as `saveShift`).
`copyNeeds` copies needs from another day shift by shift (same start, end and label), all in one
transaction: one refused shift leaves the whole day unchanged.

## Routes (module `helfer`)

| Route | Level | Does |
|---|---|---|
| `GET /api/helfer/planner?season=` | read | collect events with days and unpublished counts |
| `GET /api/helfer/days/:dayId/plan` | read | shifts with needs and planned counts; registrations with name, team, availability, note, draft and published |
| `POST /api/helfer/assign` | write | `{registrationId, shiftId, taskId, override}`; `shiftId: null` takes the helper out |
| `POST /api/helfer/days/:dayId/publish` | write | publish, audited |
| `GET/POST /api/helfer/tasks` | read/write | list; create or change (audited) |
| `PUT /api/helfer/shifts/:shiftId/needs` | write | replace needs (audited) |
| `POST /api/helfer/days/:dayId/copy-needs` | write | `{fromDayId}` (audited) |

## Screens (C6c, admin tab "Helfer")

Visible with module `helfer` (read); changing needs `write`.

- Season and day picker; days with unpublished changes show "(n offen)".
- Left: registered helpers not yet in the plan with team, reported time and note, filterable by
  window; below them the reserve. Right: shifts with "Bar 1/2 · Grill 0/1" and the planned helpers.
- Every helper has one select with all places of the day ("Früh · Bar (1/2)"); full places are
  disabled except for whoever holds them. Keyboard only, no drag and drop.
- A choice is sent once it rests for half a second, so arrow keys on a closed select make one request.
- Refusals show at the helper's row (outside the reported time: "Trotzdem einteilen"); focus stays on
  the helper's select after every assignment.
- Rows whose draft differs from what was published are outlined and marked "geändert"; "Einteilung veröffentlichen (n)" asks
  once more ("n Personen bekommen eine Mail") before it sends.
- Per shift "Bedarf bearbeiten"; "Bedarf übernehmen von …" copies from another day of the season.
- Task catalogue: create, deactivate and activate again.
