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
- Each Helferpunkte event becomes a hidden, closed collect-mode event with one day per date (`13.6.`, `11./12.7.`,
  `17.–26.7.`; `a./b.` needs a < b); each Einsatz a `completed` "Ganzer Tag" registration on the first day, with
  a history row. Collect mode, so "Helfer eintragen" (C7g) can add forgotten helpers by day without shifts.
  No outbox rows, no reminders. Points must be in half steps.
- The same person entered twice (two Helferpunkte rows mapping to one person) gets one assignment and one
  Einsatz per event; the old page counted both, so parity fails and nothing is written.
- Parity: `auswerten` over today's Helferpunkte tables and over the new data must give the same points,
  squad and helpers for every team, or nothing is written. Without `--apply` it always rolls back.
- Refuses a second run (events or assignments for the season exist).

Dry run on a copy of live (7 Dec 2026): 9 events, 20 days, 162 registrations, 126 assignments; persons 126
by id, 20 by name, 4 new; all 14 teams equal.

Live it runs together with C8b (the page reading the new data); until then the Helferpunkte admin keeps
writing its own tables and a run would go stale.

## C8b – the page reads the helper data

- `ladeDaten` (`products/helferpunkte/server/src/db.ts`) keeps saison, regeln, teams and the Abgleich report in
  `helferpunkte`; events, Einsätze and the squads come from `helferDatenFromCore` for the season (a year;
  anything else gives empty lists). Event dates are shown as before ("17.–26.7.", `datumOf`).
- Squad = primary `core.team_assignment` of the season (any kind, as before). Helpers without a Hauptteam
  (guests, parents) show in the admin list and count for no team; so does a squad member whose core team has
  no Helferpunkte team. The public page still shows sums and the captain only.
- Events: all of the season that are visible, plus hidden ones with at least one counted Einsatz (the imported
  2026 events); a hidden draft stays off the page.
- 2026 is a snapshot: the import writes the 2026 assignments once, and the central admin edits the current
  season. Changing a 2026 squad means editing `core.team_assignment` for 2026 directly.
- Migration 0016: `tcw_helfer` reads only `core.person (id, name)`, `core.team_assignment (person_id,
  team_id, season, is_primary)`, `helfer.event (id, season, name, points, visible)`, `helfer.event_day (event_id, day)`,
  `helfer.registration (person_id, event_id, status)`. One pool, search path `helferpunkte, core, helfer`.
- The Helferpunkte admin no longer edits events, persons or Einsätze (routes and `speicherePerson` gone; the
  Excel and Waidcup-plan importers too). It edits saison, regeln and Einzel per team. Einsätze are recorded
  in the TCW admin (Helfer: "Helfer eintragen", status erledigt).
- The Abgleich syncs teams and captains only; `personen`, `einsaetze` and `events` in `helferpunkte` stay as
  an archive of the old data, read by nobody. Before a team is deleted its archive rows lose `team_id`.
- Rows are not narrowed: the login can read every person's name and every registration status. A view per
  season would narrow it; not done.

Live order (TrueNAS, 3108/3109): #43 deployed and Helfer rights given first; then save today's
`/api/auswertung`, stop the app, restore point, migration 0016, import dry run, `--apply`, deploy and start,
compare the 14 teams with the saved JSON. A second `--apply` is refused; a retry needs the imported 2026
events, registrations and assignments deleted (the restore point covers the whole shared database).

Open: a new season (2027) needs `core.team_assignment` rows for that season, otherwise every squad is empty.
