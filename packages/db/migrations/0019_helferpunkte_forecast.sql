-- 0019: Helferpunkte forecast, and "Meine Einsätze" computes team points exactly like the Helferpunkte page
-- (helferpunkteDaten in packages/core/src/services/helfer/helferpunkte-import.ts). (0018 belongs to a parallel change.)

-- tcw_helfer: the forecast counts firm registrations from today on, so it needs the registration's day.
GRANT SELECT (day_id) ON helfer.registration TO tcw_helfer;
GRANT SELECT (id) ON helfer.event_day TO tcw_helfer;

-- tcw_member: the page's season and rules (not the sync report, which names persons) and the public team
-- columns (name, singles, captain as shown on the public page). Nothing else in helferpunkte.
CREATE VIEW helferpunkte.wertung_einstellungen AS
  SELECT schluessel, wert FROM helferpunkte.einstellungen WHERE schluessel IN ('saison', 'regeln');
GRANT USAGE ON SCHEMA helferpunkte TO tcw_member;
GRANT SELECT ON helferpunkte.wertung_einstellungen TO tcw_member, tcw_helfer;
GRANT SELECT (id, name, einzel, sortierung, extern_id, captain) ON helferpunkte.teams TO tcw_member;
