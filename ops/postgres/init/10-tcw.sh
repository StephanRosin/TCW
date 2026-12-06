#!/bin/bash
# Runs once, when the data directory is initialised: role passwords and the tcw database.
# Passwords come from the env file on the box; psql variables keep them out of the command line.
set -euo pipefail
: "${TCW_MIGRATOR_PASSWORD:?missing}" "${TCW_SHADOW_PASSWORD:?missing}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" \
  -v migrator="$TCW_MIGRATOR_PASSWORD" -v shadow="$TCW_SHADOW_PASSWORD" <<'SQL'
ALTER ROLE tcw_migrator PASSWORD :'migrator';
ALTER ROLE tcw_shadow PASSWORD :'shadow';
-- C collation: ORDER BY compares like SQLite (byte order), so ported queries sort the same.
CREATE DATABASE tcw OWNER tcw_migrator TEMPLATE template0 ENCODING 'UTF8' LOCALE 'C';
REVOKE CONNECT ON DATABASE tcw FROM PUBLIC;
GRANT CONNECT ON DATABASE tcw TO tcw_migrator, tcw_reader, tcw_writer;
SQL
