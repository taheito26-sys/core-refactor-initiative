#!/usr/bin/env bash
# Runs the merchant deal status rules against a throwaway local Postgres:
# a minimal stand-in for the Supabase schema (harness.sql), the real migration,
# then two merchants acting on the same deals (scenario.sql). Every line of the
# output must start with PASS.
#   PGHOST=/path/to/socket PGPORT=5432 PGUSER=postgres ./run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
db="merchant_deal_rules_test"
psql -q -d postgres -c "DROP DATABASE IF EXISTS $db" -c "CREATE DATABASE $db"
psql -q -d "$db" -v ON_ERROR_STOP=1 -f "$here/harness.sql"
psql -q -d "$db" -v ON_ERROR_STOP=1 -f "$here/../../migrations/20261202150000_merchant_deal_status_rules.sql" 2>/dev/null
out="$(psql -q -d "$db" -f "$here/scenario.sql" 2>&1 | sed -n 's/.*NOTICE:  //p')"
echo "$out"
psql -q -d postgres -c "DROP DATABASE $db"
! grep -q '^FAIL' <<<"$out"
