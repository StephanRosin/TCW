#!/usr/bin/env bash
# Spielt die Helferauswertung auf den TrueNAS (Muster wie sports-dashboard):
# rsync als truenas_admin, Neubau über das Konto deploy (sudoers: nur docker).
# Die Datenbank liegt ausserhalb des synchronisierten Baums in .../tcw-helfer/daten.
set -euo pipefail

SYNC_HOST="truenas_admin@192.168.178.94"
DEPLOY_HOST="deploy@192.168.178.94"
TARGET_DIR="/mnt/Appspool/apps/tcw-helfer/repo"
REPO_ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"

# Bilder der anderen Apps braucht der Build nicht; /data/ ist das Datenverzeichnis des Spielbetriebs.
# Was Git ignoriert (Testkopien der Datenbanken, Baseline-Bilder, Werkzeugordner), bleibt lokal.
rsync -a --delete --delete-excluded --stats --filter=':- .gitignore' \
  --exclude '.git' --exclude 'node_modules' --exclude 'dist' --exclude '/data/' --exclude '/docs/' \
  --exclude '/backups/' --exclude '/logs/' --exclude '.env' \
  --exclude '/products/spielbetrieb/web/public/' --exclude '/products/waidcup/web/public/' \
  "${REPO_ROOT}/" "${SYNC_HOST}:${TARGET_DIR}/" | grep -E "transferred|deleted"

echo "Sync fertig, baue den Container neu ..."
ssh "${DEPLOY_HOST}" "cd ${TARGET_DIR}/products/helferpunkte/server && sudo -n docker compose up -d --build --force-recreate"

for _ in $(seq 1 30); do
  state=$(ssh "${DEPLOY_HOST}" "sudo -n docker inspect --format '{{.State.Health.Status}}' tcw-helfer" 2>/dev/null || true)
  case "${state}" in
    healthy) echo "tcw-helfer ist healthy."; exit 0 ;;
    unhealthy) echo "tcw-helfer meldet unhealthy - Container-Log prüfen." >&2; exit 1 ;;
    *) ;; # starting oder ssh-Fehler: weiter warten
  esac
  sleep 3
done
echo "tcw-helfer wurde in 90 s nicht healthy - Container prüfen." >&2
exit 1
