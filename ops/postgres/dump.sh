#!/bin/bash
# Nightly logical dump of the tcw database (Phase B2), run by TrueNAS cron as root:
#   /bin/bash /mnt/Appspool/apps/tcw-postgres/dump.sh
# pg_dump -Fc runs inside tcw-postgres as the local postgres user and is encrypted there with age
# to the public key pgbackrest/backup-age.pub; the private key is not on the TrueNAS (Vaultwarden).
# Keeps the newest 30 dumps plus the first dump of each of the last 12 months.
set -euo pipefail
T=/mnt/Appspool/apps/tcw-postgres
D=$T/dumps
mkdir -p "$D" "$T/logs"
exec >>"$T/logs/dump.log" 2>&1
echo "== $(date '+%F %T')"
file="$D/tcw-$(date +%F).dump.age"
trap 'rm -f "$file.tmp"' EXIT
# pipefail inside the container: a failing pg_dump must fail the job, not leave an encrypted
# empty file (age happily encrypts nothing).
docker exec tcw-postgres bash -o pipefail -c \
  'gosu postgres pg_dump -Fc -d tcw | age -r "$(cat /etc/pgbackrest/backup-age.pub)"' >"$file.tmp"
grep -q "age-encryption.org/v1" < <(head -c 21 "$file.tmp") || { echo "Dump ohne age-Kopf"; exit 1; }
mv "$file.tmp" "$file"
# A WAL drop (archive queue full while the t640 was away) is logged only here: fail the job so the
# watcher raises it. The dump itself is written either way.
if grep -q "dropped WAL file" < <(docker logs --since 25h tcw-postgres 2>&1); then
  echo "WAL verworfen (Archiv-Warteschlange voll): Luecke in der Zeitpunkt-Wiederherstellung, neue Vollsicherung noetig"
  exit 1
fi
cd "$D"
# Names are tcw-YYYY-MM-DD.dump.age: field 2-3 is the month.
keep=$( { ls -1 tcw-*.dump.age | sort -r | head -n 30
          ls -1 tcw-*.dump.age | sort | awk -F- '!seen[$2"-"$3]++' | tail -n 12; } | sort -u)
for old in tcw-*.dump.age; do grep -qxF "$old" <<<"$keep" || rm -f "$old"; done
echo "ok $(basename "$file") $(stat -c %s "$file") Bytes, $(ls "$D" | wc -l) Dumps"
date '+%F %T' >"$T/logs/dump.ok"
