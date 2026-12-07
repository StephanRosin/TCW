-- 0013: tcw_member may connect (Phase C5). It is in no group role, so like tcw_helfer (0002) it needs
-- CONNECT of its own; 0012 granted the tables but not the database. Found when the app first logged in.
DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO tcw_member', current_database());
END
$$;
