-- 0017: an event can link to its description on the club website. Code: packages/core/src/services/helfer/events.ts.
-- tcw_member reads the whole table (0012), so the member app sees the link without a new grant.

ALTER TABLE helfer.event ADD COLUMN link text NOT NULL DEFAULT '' CHECK (link = '' OR link LIKE 'https://%');
