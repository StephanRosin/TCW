-- 0016: the Helferpunkte page counts from the helper data (Phase C8b). Code: products/helferpunkte/server/src/db.ts,
-- packages/core/src/services/helfer/helferpunkte-import.ts (helferDatenFromCore).
-- tcw_helfer reads exactly what the evaluation needs: events with points and days, who did what (status),
-- persons' names, Hauptteam per season, whether an event is visible. No addresses, notes, devices or history.

GRANT USAGE ON SCHEMA helfer TO tcw_helfer;
GRANT SELECT (id, name) ON core.person TO tcw_helfer;
GRANT SELECT (person_id, team_id, season, is_primary) ON core.team_assignment TO tcw_helfer;
GRANT SELECT (id, season, name, points, visible) ON helfer.event TO tcw_helfer;
GRANT SELECT (event_id, day) ON helfer.event_day TO tcw_helfer;
GRANT SELECT (person_id, event_id, status) ON helfer.registration TO tcw_helfer;
