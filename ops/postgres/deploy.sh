#!/usr/bin/env bash
# Syncs the PostgreSQL container config to the TrueNAS and (re)starts it.
# One-time bootstrap (dataset, TLS key, env file with the passwords, pgbackrest/tls): see the vault
# page TCW/Plattform/PostgreSQL. data/, tls/, secrets/ and pgbackrest/tls/ are never touched here.
set -euo pipefail

SYNC_HOST="truenas_admin@192.168.178.94"
DEPLOY_HOST="deploy@192.168.178.94"
TARGET_DIR="/mnt/Appspool/apps/tcw-postgres"
REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

# --inplace: pg_hba.conf is bind-mounted as a single file; a rename would leave the container on the
# old inode, and the reload below would re-read the stale rules.
rsync -a --inplace --stats \
  "${REPO_ROOT}/ops/postgres/compose.yaml" "${REPO_ROOT}/ops/postgres/pg_hba.conf" \
  "${REPO_ROOT}/packages/db/sql/roles.sql" "${SYNC_HOST}:${TARGET_DIR}/" | grep -E "transferred"
rsync -a "${REPO_ROOT}/ops/postgres/init/" "${SYNC_HOST}:${TARGET_DIR}/init/"
# Image (pgBackRest + age), dump job and pgBackRest config; pgbackrest/tls/ stays on the box.
rsync -a "${REPO_ROOT}/ops/postgres/Dockerfile" "${REPO_ROOT}/ops/postgres/.dockerignore" "${REPO_ROOT}/ops/postgres/dump.sh" "${SYNC_HOST}:${TARGET_DIR}/"
rsync -a "${REPO_ROOT}/ops/postgres/pgbackrest/pgbackrest.conf" "${REPO_ROOT}/ops/postgres/pgbackrest/backup-age.pub" \
  "${SYNC_HOST}:${TARGET_DIR}/pgbackrest/"

ssh "${DEPLOY_HOST}" "cd ${TARGET_DIR} && sudo -n docker compose up -d --build"

state=""
for _ in $(seq 1 45); do
  state=$(ssh "${DEPLOY_HOST}" "sudo -n docker inspect --format '{{.State.Health.Status}}' tcw-postgres" 2>/dev/null || true)
  [[ "${state}" == "healthy" ]] && break
  sleep 2
done
if [[ "${state}" != "healthy" ]]; then
  echo "tcw-postgres wurde nicht healthy (letzter Zustand: ${state:-unbekannt})." >&2
  exit 1
fi
# pg_hba.conf changes need a reload, not a restart; only once the server accepts connections.
ssh "${DEPLOY_HOST}" "sudo -n docker exec tcw-postgres gosu postgres psql -tAc 'SELECT pg_reload_conf()'" >/dev/null
echo "tcw-postgres ist healthy, Konfiguration neu geladen."

