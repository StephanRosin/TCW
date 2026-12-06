#!/usr/bin/env bash
# Job wrapper on the t640, called by the systemd units tcw-backup-<job>.service (as root):
#   run.sh full | diff | drill
# Log in $BASE/logs/<job>.log, success stamp $BASE/state/<job>.ok (read by the watcher: missing or
# older than its interval = alarm).
set -uo pipefail
export BASE=/home/stephan/tcw-backup
job=${1:?full|diff|drill}
mkdir -p "$BASE/logs" "$BASE/state"
exec >>"$BASE/logs/$job.log" 2>&1
echo "== $(date '+%F %T') $job"
case $job in
  full|diff) docker exec tcw-pgbackrest-repo pgbackrest --stanza=tcw --type="$job" backup \
               && docker exec tcw-pgbackrest-repo pgbackrest --stanza=tcw check ;;
  drill) LIVE_PSQL="ssh -i /home/stephan/.ssh/id_truenas_sicherung -o BatchMode=yes root@192.168.178.94 docker exec -i tcw-postgres gosu postgres psql -XAtq -d tcw" \
           "$BASE/restore-drill.sh" ;;
  *) echo "unbekannter Job $job"; exit 2 ;;
esac
rc=$?
if (( rc == 0 )); then
  date '+%F %T' >"$BASE/state/$job.ok"
  # One stamp for "the newest backup": full on Sunday, diff on the other days.
  [[ $job != drill ]] && date '+%F %T' >"$BASE/state/backup.ok"
  echo ok
else
  echo "FEHLER rc=$rc"
fi
exit $rc
