#!/usr/bin/env bash
set -euo pipefail

if [[ "${GITHUB_ACTIONS:-}" != true || "${RUNNER_ENVIRONMENT:-}" != github-hosted ]]; then
  printf 'Die TEST-Rücksicherung benötigt einen frischen GitHub-Runner.\n' >&2
  exit 1
fi

marker="${RUNNER_TEMP:?}/kreile-testmonat-${GITHUB_RUN_ID:?}.started"
if [[ ! -f "$marker" ]]; then
  printf 'Die Quelldatenbank wurde in diesem Ablauf noch nicht eingerichtet.\n' >&2
  exit 1
fi

restore_dir=e2e/testmonat/restore
migrations_link="$restore_dir/supabase/migrations"
source_db=supabase_db_02_app
target_db=supabase_db_kreile_testmonat_restore
source_storage=supabase_storage_02_app
target_storage=supabase_storage_kreile_testmonat_restore

if docker container inspect "$target_db" >/dev/null 2>&1; then
  printf 'Die lokale Rücksicherungsdatenbank besteht bereits.\n' >&2
  exit 1
fi
ln -s "$PWD/supabase/migrations" "$migrations_link"
trap 'unlink "$migrations_link"' EXIT
# Die Rücksicherung benutzt PostgreSQL und das Dateivolumen direkt.
# Ihre tatsächlichen Zugriffe unten entscheiden, ob sie abgeschlossen ist.
./node_modules/.bin/supabase --workdir "$restore_dir" start --ignore-health-check \
  --exclude postgrest,postgres-meta,edge-runtime >/dev/null

for storage in "$source_storage" "$target_storage"; do
  mount_type=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/mnt"}}{{.Type}}{{end}}{{end}}' "$storage")
  [[ "$mount_type" == volume ]] || { printf 'Lokales Dateivolumen fehlt.\n' >&2; exit 1; }
done
docker exec "$source_storage" sh -ec 'test -r /mnt && test -x /mnt'
docker exec "$target_storage" sh -ec 'test -w /mnt && test -x /mnt'

truncate_sql=$(docker exec "$target_db" psql -X -qAt -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -c "
  SELECT 'TRUNCATE TABLE ' || string_agg(format('%I.%I', schemaname, tablename), ', ' ORDER BY schemaname, tablename)
    || ' RESTART IDENTITY;'
  FROM pg_tables
  WHERE schemaname IN ('public', 'private', 'auth', 'storage')
    AND (schemaname, tablename) NOT IN (('auth', 'schema_migrations'), ('storage', 'migrations'));
")
[[ -n "$truncate_sql" ]] || { printf 'Tabellen der Rücksicherung fehlen.\n' >&2; exit 1; }

# The common migrations already created the schema. Copy the TEST rows in one
# transaction, including auth and storage metadata, but keep service migrations.
{
  printf 'BEGIN;\nSET LOCAL session_replication_role = replica;\n%s\n' "$truncate_sql"
  docker exec "$source_db" pg_dump -U supabase_admin -d postgres --data-only \
    --schema=public --schema=private --schema=auth --schema=storage \
    --exclude-table-data=auth.schema_migrations --exclude-table-data=storage.migrations || exit 1
  printf '\nCOMMIT;\n'
} | docker exec -i "$target_db" psql -X -q -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -v VERBOSITY=terse

# Object bytes live in the file backend, independently of storage.objects.
docker exec "$source_storage" tar -C /mnt -cf - . |
  docker exec -i "$target_storage" tar -C /mnt -xf -
printf 'TEST-Daten und Originaldateien in die zweite Instanz übertragen.\n'
