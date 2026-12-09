-- 0019: the Helferpunkte forecast counts firm registrations from today on (plannedEvents in
-- packages/core/src/services/helfer/points.ts). tcw_helfer needs the registration's day for that; still no
-- addresses, notes or shifts. (0018 belongs to a parallel change.)

GRANT SELECT (day_id) ON helfer.registration TO tcw_helfer;
GRANT SELECT (id) ON helfer.event_day TO tcw_helfer;
