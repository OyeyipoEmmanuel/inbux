#!/bin/sh
# Copies the databases while Inbux runs, checks each copy and keeps two weeks of them.
# To go back: stop inbux, gunzip a copy over the .db file, remove its -wal and -shm, start inbux.
set -eu
from=/opt/inbux/.secrets
to=/var/backups/inbux
day=$(date -u +%F)
for db in "$from"/*.db; do
	name=$(basename "$db" .db)
	copy="$to/$name-$day.db"
	sqlite3 "$db" ".timeout 10000" ".backup '$copy'"
	[ "$(sqlite3 "$copy" 'PRAGMA integrity_check')" = ok ] || { echo "the copy of $name is damaged" >&2; exit 1; }
	gzip -f "$copy"
done
find "$to" -name '*.db.gz' -mtime +14 -delete
echo "backed up: $(ls "$to" | wc -l) copies kept"
