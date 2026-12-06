#!/usr/bin/env bash
# Restore drill for the TCW PostgreSQL (Phase B2), runs on the repository host (t640).
#
#   restore-drill.sh            restore the live database to a fresh restore point in a throwaway
#                               container and compare every table with live at that point
#
# 1. Reference on live (LIVE_PSQL, a command that runs `psql -d tcw` on the live instance as
#    superuser and reads SQL from stdin): in one transaction, lock every app table against writes
#    (SHARE mode, well under a second), take row count and md5 of each table and create a named
#    restore point. Every write is therefore either in the reference and before the point, or after
#    both — the apps keep writing (B4) without causing a false difference.
# 2. `pgbackrest check` on the repo container: forces a WAL switch and waits until that WAL (with the
#    restore point) is archived.
# 3. Restores the newest backup plus archived WAL up to the restore point into a temporary directory
#    and starts a throwaway postgres (same image, no network) on it until recovery has finished.
#    Recovery fails if the point is never reached.
# 4. Compares the restore with the reference, plus domain checks. Exit 1 on any difference (the
#    stamp is written by run.sh).
set -euo pipefail

REPO_CONTAINER=${REPO_CONTAINER:-tcw-pgbackrest-repo}
IMAGE=${IMAGE:-tcw-postgres-local}
BASE=${BASE:-$HOME/tcw-backup}
STATE=${STATE:-$BASE/state}
DOCKER=${DOCKER:-docker}
: "${LIVE_PSQL:?LIVE_PSQL fehlt (Befehl, der psql -d tcw auf der Live-Datenbank ausführt)}"

HASH_SQL=$(cat <<'SQL'
SELECT format('SELECT %L, count(*), md5(coalesce(string_agg(t::text, E''\n'' ORDER BY t::text), '''')) FROM %I.%I t',
              schemaname || '.' || tablename, schemaname, tablename)
FROM pg_tables
WHERE schemaname IN ('core', 'spielbetrieb', 'tournament', 'waidcup', 'helferpunkte', 'auth')
ORDER BY 1 \gexec
SQL
)
# READ COMMITTED: with all tables locked no one can commit in between, so every statement sees the
# same state. lock_timeout below deadlock_timeout (1 s): the drill gives up before PostgreSQL could
# pick an app transaction as the deadlock victim; transaction_timeout caps how long apps wait (their
# lock_timeout is 15 s). The caller retries.
REFERENCE_SQL=$(cat <<SQL
BEGIN;
SET LOCAL lock_timeout = '500ms';
SET LOCAL transaction_timeout = '10s';
DO \$\$
DECLARE t record;
BEGIN
  FOR t IN SELECT schemaname, tablename FROM pg_tables
           WHERE schemaname IN ('core', 'spielbetrieb', 'tournament', 'waidcup', 'helferpunkte', 'auth') ORDER BY 1, 2 LOOP
    EXECUTE format('LOCK TABLE %I.%I IN SHARE MODE', t.schemaname, t.tablename);
  END LOOP;
END
\$\$;
$HASH_SQL
SELECT pg_create_restore_point(:'point') AS lsn \gset
COMMIT;
SQL
)

work=$(mktemp -d "${TMPDIR:-/tmp}/tcw-drill.XXXXXX")
name="tcw-drill-$$"
cleanup() { $DOCKER rm -f "$name" >/dev/null 2>&1 || true; $DOCKER run --rm -v "$work:/w" "$IMAGE" rm -rf /w/data >/dev/null 2>&1 || true; rm -rf "$work"; }
trap cleanup EXIT
mkdir -p "$STATE" "$work/data"
started=$(date +%s)

echo "== $(date '+%F %T') Restore-Drill"
# Restore from the backup that is newest now: one finishing later would start after the point.
backup=$($DOCKER exec "$REPO_CONTAINER" pgbackrest --stanza=tcw --output=json info | grep -o '"label":"[^"]*"' | tail -1 | cut -d'"' -f4)
[[ -n "$backup" ]] || { echo "Keine Sicherung im Repository"; exit 1; }
live=""
for attempt in 1 2 3 4 5; do
  # A new name per attempt: a failed attempt may already have created its point.
  point="tcw-drill-$(date +%Y%m%d-%H%M%S)-$attempt"
  live=$(eval "$LIVE_PSQL -v point=$point" <<<"$REFERENCE_SQL") && break
  live=""
  echo "Referenz auf live, Versuch $attempt fehlgeschlagen"
  sleep 5
done
[[ -n "$live" ]] || { echo "Keine Referenz auf live"; exit 1; }
$DOCKER exec "$REPO_CONTAINER" pgbackrest --stanza=tcw check

# Restore as postgres (999) into $work/data, reading the repository read-only; restore_command
# (archive-get) then works from the same mounted repository. Runs as root (systemd): the cipher
# passphrase reaches the container through an --env-file pipe, which sudo would close.
$DOCKER run --rm --network none --user 0:0 -v "$work/data:/var/lib/postgresql" "$IMAGE" chown 999:999 /var/lib/postgresql
repo_dir=$($DOCKER inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/pgbackrest"}}{{.Source}}{{end}}{{end}}' "$REPO_CONTAINER")
pgbr=(--stanza=tcw --repo1-path=/var/lib/pgbackrest --repo1-cipher-type=aes-256-cbc
      --pg1-path=/var/lib/postgresql/18/docker --log-level-console=warn --log-path=/tmp --lock-path=/tmp)
$DOCKER run -d --name "$name" --network none --user 999:999 \
  --env-file <($DOCKER exec "$REPO_CONTAINER" env | grep '^PGBACKREST_REPO1_CIPHER_PASS=') \
  -v "$work/data:/var/lib/postgresql" -v "$repo_dir:/var/lib/pgbackrest:ro" \
  "$IMAGE" sleep infinity >/dev/null
$DOCKER exec "$name" sh -c ': > /tmp/pgbackrest.conf' # no config file: everything on the command line
$DOCKER exec "$name" pgbackrest --config=/tmp/pgbackrest.conf "${pgbr[@]}" --set="$backup" --type=name --target="$point" --target-action=promote restore
# restore_command must find the repository the same way inside this container.
$DOCKER exec "$name" sh -c "echo \"restore_command = 'pgbackrest --config=/tmp/pgbackrest.conf ${pgbr[*]} archive-get %f \\\"%p\\\"'\" >> /var/lib/postgresql/18/docker/postgresql.auto.conf"
$DOCKER exec -d "$name" postgres -D /var/lib/postgresql/18/docker -c listen_addresses= -c archive_mode=off >/dev/null
for _ in $(seq 1 120); do
  [[ $($DOCKER exec "$name" psql -XAtqc 'SELECT NOT pg_is_in_recovery()' 2>/dev/null) == t ]] && break
  sleep 2
done
[[ $($DOCKER exec "$name" psql -XAtqc 'SELECT NOT pg_is_in_recovery()') == t ]] || { echo "Recovery nicht fertig"; exit 1; }

restored=$($DOCKER exec -i "$name" psql -XAtq -v ON_ERROR_STOP=1 -d tcw <<<"$HASH_SQL")
tables=$(wc -l <<<"$restored")
if [[ "$restored" != "$live" ]]; then
  echo "ABWEICHUNG zwischen Wiederherstellung und Live-Datenbank:"
  diff <(echo "$live") <(echo "$restored") | head -20
  exit 1
fi
teams=$($DOCKER exec "$name" psql -XAtq -d tcw -c 'SELECT count(*) FROM core.team')
events=$($DOCKER exec "$name" psql -XAtq -d tcw -c 'SELECT count(*) FROM helferpunkte.events')
if [[ ${REQUIRE_DATA:-1} == 1 ]] && (( teams == 0 || events == 0 )); then
  echo "Wiederhergestellt, aber leer: teams=$teams, helferpunkte.events=$events"; exit 1
fi
echo "ok: $tables Tabellen identisch mit live am Wiederherstellungspunkt $point, teams=$teams, helferpunkte.events=$events, Sicherung $backup, $(( $(date +%s) - started )) s"
