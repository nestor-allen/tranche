#!/bin/sh
set -e
rm -f "$PGDATA/postmaster.pid" # left behind if the container was killed
pg_ctl start -w -t 120 -l /tmp/postgres.log || { cat /tmp/postgres.log; exit 1; }
exec node apps/api/src/demoServer.ts
