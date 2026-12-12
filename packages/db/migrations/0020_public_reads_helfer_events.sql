-- 0020: the public Spielbetrieb start page names the next helper event (packages/core/src/services/helfer/public-next.ts).
-- tcw_public reads exactly that: visible events' names and their days and shift times. No persons, registrations or notes.

GRANT USAGE ON SCHEMA helfer TO tcw_public;
GRANT SELECT (id, name, visible) ON helfer.event TO tcw_public;
GRANT SELECT (id, event_id, day) ON helfer.event_day TO tcw_public;
GRANT SELECT (day_id, starts, ends) ON helfer.shift TO tcw_public;
