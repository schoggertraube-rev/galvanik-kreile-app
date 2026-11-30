#!/usr/bin/env bash
set -euo pipefail

if [[ "${GITHUB_ACTIONS:-}" != true || "${RUNNER_ENVIRONMENT:-}" != github-hosted ]]; then
  printf 'Der TEST-Monat benötigt einen frischen GitHub-Runner.\n' >&2
  exit 1
fi

marker="${RUNNER_TEMP:?}/kreile-testmonat-${GITHUB_RUN_ID:?}.started"

docker info --format '{{.ServerVersion}}' >/dev/null
if docker container inspect supabase_db_02_app >/dev/null 2>&1; then
  printf 'Die lokale Quelldatenbank besteht bereits.\n' >&2
  exit 1
fi

npm run quality:supabase-cli
./node_modules/.bin/supabase start >/dev/null
./node_modules/.bin/supabase db reset --local --no-seed
touch "$marker"
