#!/usr/bin/env bash
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: $0 <backup-file.sql.gz>" >&2
  exit 1
fi
if [ -z "${DATABASE_URL:-}" ]; then
  echo "Set DATABASE_URL before running restore." >&2
  exit 1
fi

gunzip -c "$1" | psql "$DATABASE_URL"
echo "Restore completed from $1"
