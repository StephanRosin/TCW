#!/usr/bin/env bash
# Syncs the pgBackRest repository host to the t640 and (re)starts it; installs the systemd timers.
# One-time bootstrap (tls/ from ops/backup/tls.sh, secrets/backup.env with the repo passphrase,
# repo/ and repo/log owned by 999): see the vault page TCW/Plattform/PostgreSQL. repo/, tls/ and
# secrets/ are never touched by this script.
set -euo pipefail

HOST="stephan@192.168.178.180"
TARGET_DIR="/home/stephan/tcw-backup"
REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

ssh "${HOST}" "mkdir -p ${TARGET_DIR}/image ${TARGET_DIR}/systemd"
# --inplace: pgbackrest.conf is a single-file bind mount; a replaced inode stays invisible to the
# running container.
rsync -a --inplace "${REPO_ROOT}/ops/backup/compose.yaml" "${REPO_ROOT}/ops/backup/pgbackrest.conf" \
  "${REPO_ROOT}/ops/backup/run.sh" "${REPO_ROOT}/ops/backup/restore-drill.sh" "${HOST}:${TARGET_DIR}/"
rsync -a "${REPO_ROOT}/ops/postgres/Dockerfile" "${HOST}:${TARGET_DIR}/image/"
rsync -a --delete "${REPO_ROOT}/ops/backup/systemd/" "${HOST}:${TARGET_DIR}/systemd/"

ssh "${HOST}" "cd ${TARGET_DIR} && sudo -n docker compose up -d --build \
  && sudo -n install -m 644 systemd/tcw-backup-* /etc/systemd/system/ \
  && sudo -n systemctl daemon-reload \
  && sudo -n systemctl enable --now tcw-backup-full.timer tcw-backup-diff.timer tcw-backup-drill.timer tcw-backup-pi.timer"
ssh "${HOST}" "sudo -n docker inspect --format '{{.State.Status}}' tcw-pgbackrest-repo"
