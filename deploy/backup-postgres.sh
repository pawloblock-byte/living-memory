#!/usr/bin/env bash
# Nightly encrypted-at-rest-friendly logical backup. Run from cron:
#   15 3 * * * DATABASE_URL=postgres://... /opt/living-memory/deploy/backup-postgres.sh
set -euo pipefail
: "${DATABASE_URL:?set DATABASE_URL}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
mkdir -p "$BACKUP_DIR"
stamp="$(date -u +%Y-%m-%dT%H-%M-%SZ)"
out="$BACKUP_DIR/living-memory-$stamp.dump.gz"
pg_dump --format=plain --no-owner --no-privileges "$DATABASE_URL" | gzip -9 > "$out"
test -s "$out"
find "$BACKUP_DIR" -type f -name 'living-memory-*.dump.gz' -mtime "+$RETENTION_DAYS" -delete
echo "backup ok: $out ($(du -h "$out" | cut -f1))"
