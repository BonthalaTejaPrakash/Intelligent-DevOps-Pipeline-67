#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-./backups}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$BACKUP_DIR"

if [ -z "${DATABASE_URL:-}" ]; then
  echo "Set DATABASE_URL before running backup." >&2
  exit 1
fi

OUT_FILE="$BACKUP_DIR/devops-intelligence-$TIMESTAMP.sql.gz"
pg_dump "$DATABASE_URL" --no-owner --no-acl | gzip > "$OUT_FILE"
echo "Backup written to $OUT_FILE"
