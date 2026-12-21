#!/bin/sh
set -eu

TEST_DB="${POSTGRES_TEST_DB:-krikbuzz_test}"

psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" \
  --dbname "$POSTGRES_DB" \
  -v test_db="$TEST_DB" \
  -v pg_user="$POSTGRES_USER" <<-EOSQL
  SELECT format('CREATE DATABASE %I OWNER %I', :'test_db', :'pg_user')
  WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = :'test_db')\gexec
EOSQL
