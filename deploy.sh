#!/bin/bash
# Deploy the app and push-worker to the NAS share. Usage: ./deploy.sh [--dry-run]
set -euo pipefail
cd "$(dirname "$0")"
DEST="/Volumes/docker/todo-pb"        # the mounted NAS share
[ -d "$DEST/pb_public" ] || { echo "NAS share not mounted at $DEST"; exit 1; }

OPTS=(-rltv --no-perms --omit-dir-times --delete --exclude='.DS_Store')
[ "${1:-}" = "--dry-run" ] && OPTS+=(--dry-run)

# App files (pc_public locally -> pb_public on the NAS)
rsync "${OPTS[@]}" --exclude='.env*' pc_public/ "$DEST/pb_public/"

# Push worker source (never node_modules or env files)
rsync "${OPTS[@]}" --exclude='node_modules' --exclude='.env*' push-worker/ "$DEST/push-worker/"

# Push pb_migrate
# rsync -rltv --no-perms --omit-dir-times --exclude='.DS_Store' pb_migrate/ "$DEST/pb_migrate/"