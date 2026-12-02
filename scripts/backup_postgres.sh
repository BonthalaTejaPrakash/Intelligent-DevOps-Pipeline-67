#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-./backups}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$BACKUP_DIR"

if [ -z "${DATABASE_URL:-}" ]; then
  echo "DATABASE_URL must be set."
  exit 1
fi

OUT_FILE="$BACKUP_DIR/devops_intelligence_${TIMESTAMP}.sql.gz"
pg_dump "$DATABASE_URL" --no-owner --no-privileges | gzip > "$OUT_FILE"
echo "Created backup: $OUT_FILE"
