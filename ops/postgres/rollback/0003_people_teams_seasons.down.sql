-- Rollback of migration 0003 (B5), for the deploy window only: with the apps stopped, run as
-- tcw_migrator in one transaction, then start the previous release. Changes made to people or
-- assignments after the migration are lost (the archive holds the state of the migration).
-- Rehearsed on a copy of live: schema and data equal the state before 0003.
BEGIN;
DROP TABLE core.team_assignment, core.person, core.season;
ALTER TABLE core.team RENAME TO teams;
ALTER TABLE core.teams SET SCHEMA spielbetrieb;
ALTER TABLE spielbetrieb.players_pre_b5 RENAME TO players;
ALTER TABLE spielbetrieb.players
  ADD CONSTRAINT players_team_id_fkey FOREIGN KEY (team_id) REFERENCES spielbetrieb.teams (id) ON DELETE CASCADE,
  ADD CONSTRAINT players_registry_id_fkey FOREIGN KEY (registry_id) REFERENCES core.player_registry (id);
GRANT SELECT ON spielbetrieb.players TO tcw_reader;
GRANT SELECT, INSERT, UPDATE, DELETE ON spielbetrieb.players TO tcw_writer;
GRANT TRUNCATE ON spielbetrieb.players TO tcw_shadow;
DELETE FROM public.schema_migrations WHERE name = '0003_people_teams_seasons.sql';
COMMIT;
