# B5: people, teams and seasons in `core`

Migration `0003_people_teams_seasons.sql`. Before, one row of `spielbetrieb.players` was both a
person and a roster slot. Now:

| Table | Holds |
|---|---|
| `core.season` | `year`, `is_current` (at most one current season, partial unique index) |
| `core.team` | the teams, moved from `spielbetrieb.teams` with ids, sequence and grants |
| `core.person` | `name`, `registry_id` (unique: one registry entry belongs to at most one person) |
| `core.team_assignment` | person, team, season, `captain_status`, `is_primary` (one Hauptteam per person and season) |

The rosters at the time of the migration became season **2027** (current). Ids were kept:
`person.id` = `team_assignment.id` = old `players.id`; both sequences continue where `players`
stopped, so ids of deleted players are never reused. `spielbetrieb.players_pre_b5` is the
untouched archive (no FKs, no app grants, no generated type).

## Two ids

- **Public `/api/teams`:** `players[].id` is the **person** id; Helferpunkte stores it as
  `spieler_id`. A person in several teams appears in each, with `secondary: true` on all but the
  Hauptteam. The Helferpunkte sync keeps only the Hauptteam entry and aborts when every team is
  empty.
- **Admin `/api/players`:** one item per assignment of the current season; `id` is the
  **assignment** id, `personId` and `isPrimary` are new. A new player whose registry entry (same
  mytennis-ID or name) already belongs to a person gets an additional team instead of a second
  person. Deleting removes the assignment only; when the Hauptteam goes, the oldest remaining
  assignment takes over (`repairPrimaries`, also after a team delete).

All former `players` readers go through `packages/core/src/services/roster.ts`
(`currentSeason`, `rosterOf`). Without a current season they throw instead of returning empty
rosters. Not built yet: switching or preparing another season in the admin UI.

## Rollback

`ops/postgres/rollback/0003_people_teams_seasons.down.sql`, for the deploy window only (apps
stopped, run as `tcw_migrator`, then start the previous release). Changes to people or
assignments made after the migration are lost. Rehearsed on a restored copy of live: migrate and
roll back as `tcw_migrator`, `pg_dump` identical to the state before.
