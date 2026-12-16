#!/usr/bin/env bash
set -euo pipefail
export TERM=dumb LC_ALL=C CI=true
set -a
source /opt/dataxx-poc/dataxx-poc.env
set +a
exec /opt/dataxx-poc/bin/dataxx-mysql-server \
  -addr 127.0.0.1:4101 \
  -user dataxx_poc \
  -password "$DATAXX_POC_FRONTEND_PASSWORD" \
  -database dataxx_poc \
  -backend-engine postgresql \
  -backend-dsn "$DATAXX_POSTGRESQL_DSN" \
  -backend-schema secure \
  -metadata-config /opt/dataxx-poc/patches/metadata.secure-wallet.postgresql.json \
  -dataxx-key-path /opt/dataxx-poc/fixtures/keyxx-inference-modern/keys \
  -dataxx-key-id keyxx-poc-modern-v1 \
  -dataxx-generation-id keyxx-poc-modern-v1 \
  -dataxx-parameter-profile keyxx-core-canonical \
  -admin-addr '' \
  -agent-addr ''
