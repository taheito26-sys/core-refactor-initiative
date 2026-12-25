#!/usr/bin/env bash
# Inspect only Git-tracked content. Do not print matching records in CI logs.
set -euo pipefail
if [[ -n "$(git ls-files -- 'Legacy Database Export/' 'Migrate/' '*.dump' '*.pgdump' '*.sql.gz')" ]]; then
  echo 'Remove database exports and backup archives from source control.' >&2
  exit 1
fi
# Keep ordinary schema migrations and synthetic test fixtures available.
if git grep --cached -IlEi 'Type: TABLE DATA;|^-- PostgreSQL database dump|^[[:space:]]*INSERT INTO auth[.](users|identities)[[:space:](]|^[[:space:]]*INSERT INTO public[.](cash_ledger|chat_messages|customer_profiles)[[:space:](].*VALUES' -- '*.sql' ':!supabase/tests/**'; then
  echo 'Remove exported database records from the SQL files above.' >&2
  exit 1
else
  result=$?
  if [[ $result -ne 1 ]]; then exit "$result"; fi
fi

# The committed Vite defaults are public configuration only.
if git show :.env | grep -Ev '^[[:space:]]*(#.*)?$|^(VITE_)?SUPABASE_(PROJECT_ID|URL|PUBLISHABLE_KEY)=|^VITE_SIGNAL_RELAY_URLS=' >/dev/null; then
  echo 'Only public Supabase settings and relay URLs belong in the tracked .env file.' >&2
  exit 1
fi
