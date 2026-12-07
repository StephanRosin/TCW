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
