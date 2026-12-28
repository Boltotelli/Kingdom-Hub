#!/usr/bin/env bash
# Runs the database tests against a throwaway database. Uses PGHOST etc. if set, otherwise starts its own server.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -z "${PGHOST:-}" ]; then
  bin=$(ls -d /usr/lib/postgresql/*/bin | tail -1); dir=$(mktemp -d)
  as=(); if [ "$(id -u)" = 0 ]; then chown postgres "$dir"; as=(runuser -u postgres --); fi
  "${as[@]}" "$bin/initdb" -D "$dir/data" -U postgres -A trust >/dev/null
  "${as[@]}" "$bin/pg_ctl" -D "$dir/data" -o "-k $dir -c listen_addresses=''" -l "$dir/log" -w start >/dev/null
  trap '"${as[@]}" "$bin/pg_ctl" -D "$dir/data" -m immediate stop >/dev/null; rm -rf "$dir"' EXIT
  export PGHOST=$dir
fi
export PGUSER=${PGUSER:-postgres} PGDATABASE=hub_test PGOPTIONS='-c client_min_messages=warning'
dropdb --if-exists hub_test --maintenance-db=postgres; createdb hub_test --maintenance-db=postgres
run() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
run -f tests/stub.sql
for file in migrations/*.sql; do
  case $file in *_schedule.sql) continue ;; esac # needs pg_cron, pg_net and Vault
  run -f "$file"
done
for test in rights import content transfers stage3 ministers redeemer discord signups discord_signups; do run -o /dev/null -f tests/helpers.sql -f "tests/$test.sql"; done
echo "Database tests passed"
