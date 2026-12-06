#!/usr/bin/env bash
# Syncs the PostgreSQL container config to the TrueNAS and (re)starts it.
# One-time bootstrap (dataset, TLS key, env file with the passwords): see the vault page
# TCW/Plattform/PostgreSQL. data/, tls/ and secrets/ on the box are never touched by this script.
set -euo pipefail

SYNC_HOST="truenas_admin@192.168.178.94"
DEPLOY_HOST="deploy@192.168.178.94"
TARGET_DIR="/mnt/Appspool/apps/tcw-postgres"
REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

rsync -a --stats \
  "${REPO_ROOT}/ops/postgres/compose.yaml" "${REPO_ROOT}/ops/postgres/pg_hba.conf" \
  "${REPO_ROOT}/packages/db/sql/roles.sql" "${SYNC_HOST}:${TARGET_DIR}/" | grep -E "transferred"
rsync -a "${REPO_ROOT}/ops/postgres/init/" "${SYNC_HOST}:${TARGET_DIR}/init/"

ssh "${DEPLOY_HOST}" "cd ${TARGET_DIR} && sudo -n docker compose up -d"
# pg_hba.conf changes need a reload, not a restart.
ssh "${DEPLOY_HOST}" "sudo -n docker exec tcw-postgres gosu postgres psql -tAc 'SELECT pg_reload_conf()'" >/dev/null

for _ in $(seq 1 30); do
  state=$(ssh "${DEPLOY_HOST}" "sudo -n docker inspect --format '{{.State.Health.Status}}' tcw-postgres" 2>/dev/null || true)
  if [[ "${state}" == "healthy" ]]; then echo "tcw-postgres ist healthy."; exit 0; fi
  sleep 2
done
echo "tcw-postgres wurde nicht healthy (letzter Zustand: ${state:-unbekannt})." >&2
exit 1
