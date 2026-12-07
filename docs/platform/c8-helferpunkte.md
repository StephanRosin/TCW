# C8 – Helferpunkte on the helper data

## C8a – moving the Helferpunkte season (one-off)

`importHelferpunkte` in `packages/core/src/services/helfer/helferpunkte-import.ts`, run by
`scripts/helferpunkte-import.ts` as `tcw_migrator` (the only role that reads `helferpunkte` and writes
`core`/`helfer`). Decision D8 plus Stephan, 7 Dec 2026: the 2026 Einsätze count as `completed`, the teams keep
exactly today's totals, helpers without a person are taken along.

- Season row 2026 (`is_current` stays on 2027) and one Hauptteam assignment per Helferpunkte person with a
  team (`personen.team_id` → `teams.extern_id` = `core.team.id`), so `earnedPoints` credits the same teams.
- Persons: `spieler_id` is the person id; otherwise exactly one person with the same `playerNameKey`
  (Fairgate import); otherwise a new person. A name that fits several persons stops the import.
- Each Helferpunkte event becomes a hidden, closed direct event with one day per date (`13.6.`, `11./12.7.`,
  `17.–26.7.`); each Einsatz a `completed` registration on the first day, without shift, with a history row.
  No outbox rows, no reminders.
- Parity: `auswerten` over today's Helferpunkte tables and over the new data must give the same points,
  squad and helpers for every team, or nothing is written. Without `--apply` it always rolls back.
- Refuses a second run (events or assignments for the season exist).

Dry run on a copy of live (7 Dec 2026): 9 events, 20 days, 162 registrations, 126 assignments; persons 126
by id, 20 by name, 4 new; all 14 teams equal.

Live it runs together with C8b (the page reading the new data); until then the Helferpunkte admin keeps
writing its own tables and a run would go stale.
