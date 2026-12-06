#!/usr/bin/env bash
# Job wrapper on the t640, called by the systemd units tcw-backup-<job>.service (as root):
#   run.sh full | diff | drill | pi
# Log in $BASE/logs/<job>.log, success stamp $BASE/state/<job>.ok (read by the watcher: missing or
# older than its interval = alarm).
set -uo pipefail
export BASE=/home/stephan/tcw-backup
job=${1:?full|diff|drill|pi}
mkdir -p "$BASE/logs" "$BASE/state"
exec >>"$BASE/logs/$job.log" 2>&1
echo "== $(date '+%F %T') $job"
case $job in
  full|diff) docker exec tcw-pgbackrest-repo pgbackrest --stanza=tcw --type="$job" backup \
               && docker exec tcw-pgbackrest-repo pgbackrest --stanza=tcw check ;;
  drill) LIVE_PSQL="ssh -i /home/stephan/.ssh/id_truenas_sicherung -o BatchMode=yes -o UserKnownHostsFile=/home/stephan/.ssh/known_hosts root@192.168.178.94 docker exec -i tcw-postgres gosu postgres psql -XAtq -v ON_ERROR_STOP=1 -d tcw" \
           "$BASE/restore-drill.sh" ;;
  # Third copy of the encrypted dumps (D4): the t640 pulls them from the TrueNAS at 07:00 and pushes
  # them to the Raspberry Pi with a key that the Pi restricts to `rrsync -wo ~/tcw-dumps` (write
  # only, no deleting or overwriting: rrsync -wo -no-del -no-overwrite; the Pi drops dumps older than
# 400 days itself).
  pi) rsync -a --include='tcw-*.dump.age' --exclude='*' \
        -e "ssh -i /home/stephan/.ssh/id_pi_tcwdump -o BatchMode=yes -o UserKnownHostsFile=/home/stephan/.ssh/known_hosts" \
        /home/stephan/sicherung/aktuell/daten/mnt_Appspool_apps_tcw-postgres_dumps/ stephan@192.168.178.98:/ ;;
  *) echo "unbekannter Job $job"; exit 2 ;;
esac
rc=$?
if (( rc == 0 )); then
  date '+%F %T' >"$BASE/state/$job.ok"
  # One stamp for "the newest backup": full on Sunday, diff on the other days.
  [[ $job == full || $job == diff ]] && date '+%F %T' >"$BASE/state/backup.ok"
  echo ok
else
  echo "FEHLER rc=$rc"
fi
exit $rc
