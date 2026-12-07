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

Raising a shift max (direct mode) or a day need (collect mode) offers the free places to the reserve at
once (`promoteInScope`, with its usual mail). Lock order: day, then shift, as in `registrations.ts`.
"Anmeldung jetzt schliessen" sets `signups_close_at` to now; it takes effect with "Speichern".
