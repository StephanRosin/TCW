-- 0021: the start page links only a day the helper app can show (packages/core/src/services/helfer/public-next.ts):
-- a "direct" day needs a shift, a "collect" day (Waidcup before the planning) does not. For that tcw_public reads the
-- event's mode as well; still no persons, registrations or notes.

GRANT SELECT (mode) ON helfer.event TO tcw_public;
