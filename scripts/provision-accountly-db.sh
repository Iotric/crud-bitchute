#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C

role='accountly_app'
database='accountly'
app_dir='/opt/accountly'

role_exists="$(runuser -u postgres -- psql -tAc "SELECT 1 FROM pg_roles WHERE rolname = '$role'")"
database_exists="$(runuser -u postgres -- psql -tAc "SELECT 1 FROM pg_database WHERE datname = '$database'")"
if [[ "$role_exists" == '1' || "$database_exists" == '1' ]]; then
  echo 'Refusing to overwrite an existing Accountly role or database.' >&2
  exit 20
fi

install -d -m 0755 "$app_dir"
umask 077
db_password="$(openssl rand -hex 32)"
session_secret="$(openssl rand -hex 48)"
admin_password="$(openssl rand -hex 24)"

runuser -u postgres -- psql -v ON_ERROR_STOP=1 --dbname=postgres -v app_password="$db_password" <<'SQL'
SELECT format('CREATE ROLE accountly_app LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION', :'app_password') \gexec
SELECT 'CREATE DATABASE accountly OWNER accountly_app' \gexec
SQL

temporary_env="$(mktemp "$app_dir/.env.XXXXXX")"
printf '%s\n' \
  'NODE_ENV=production' \
  "DATABASE_URL=postgresql://${role}:${db_password}@127.0.0.1:5432/${database}?schema=public" \
  "SESSION_SECRET=${session_secret}" \
  'FRONTEND_ORIGIN=http://localhost:3000' \
  'API_ORIGIN=http://127.0.0.1:5050' \
  'PORT=5050' \
  'HOST=127.0.0.1' \
  'TRUST_PROXY=0' \
  'COOKIE_NAME=accountly_sid' \
  'COOKIE_SAMESITE=lax' \
  'COOKIE_SECURE=false' \
  "ADMIN_PASSWORD=${admin_password}" >"$temporary_env"
chmod 0600 "$temporary_env"
mv "$temporary_env" "$app_dir/.env"

echo 'DATABASE_CREATED=accountly'
echo 'DATABASE_ROLE_CREATED=accountly_app'
echo 'ENV_FILE=/opt/accountly/.env'
echo 'PROVISION_EXIT=0'
