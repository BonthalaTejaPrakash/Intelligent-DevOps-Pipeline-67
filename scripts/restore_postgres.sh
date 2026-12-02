#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ] || [ -z "${DATABASE_URL:-}" ]; then
  echo "Usage: DATABASE_URL=... $0 <backup-file.sql.gz>"
  exit 1
fi

gunzip -c "$1" | psql "$DATABASE_URL"
echo "Restore complete from $1"
