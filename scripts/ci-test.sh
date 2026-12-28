#!/usr/bin/env bash
# GitHub-hosted Linux runner only. Run the entire suite in a fresh network namespace.
set -euo pipefail
umask 077
[[ "$CI" == true && "$EUID" != 0 && "$(ip -o link show | awk -F': ' '{print $2}')" == lo ]] || {
  echo 'The test runner requires an isolated, loopback-only network namespace.' >&2
  exit 1
}
export PATH="/usr/lib/postgresql/17/bin:$PATH"
scratch=$(mktemp -d "${RUNNER_TEMP:?}/botdesk-ci.XXXXXXXX")
export TEST_DATABASE_DIRECTORY="$scratch/cluster"
export PGUSER=ci_owner PGHOST=127.0.0.1 PGPORT=57183 PGDATABASE=botdesk_ci_test
PGPASSWORD=$(openssl rand -hex 24)
export PGPASSWORD
export TEST_DATABASE_URL="postgresql://$PGUSER:$PGPASSWORD@$PGHOST:$PGPORT/$PGDATABASE"
export DATABASE_URL="$TEST_DATABASE_URL"

initdb -D "$TEST_DATABASE_DIRECTORY" -U "$PGUSER" -E UTF8 --locale=C \
  --auth=scram-sha-256 --pwfile=<(printf '%s\n' "$PGPASSWORD")
pg_ctl -D "$TEST_DATABASE_DIRECTORY" -l "$scratch/postgres.log" \
  -o "-h $PGHOST -p $PGPORT -k $scratch" -w start
trap 'pg_ctl -D "$TEST_DATABASE_DIRECTORY" -m fast -w stop' EXIT
createdb "$PGDATABASE"
node_modules/.bin/tsx -e "import verify from './apps/api/src/test/verify-test-database'; verify()"
node_modules/.bin/prisma migrate diff --from-empty --to-schema-datamodel apps/api/prisma/schema.prisma \
  --script --output "$scratch/schema.sql"
psql -X -1 -v ON_ERROR_STOP=1 -v expected_database="$PGDATABASE" -v runtime_role=ci_runtime \
  -f scripts/new-database-checks.sql -c 'CREATE ROLE ci_runtime LOGIN' \
  -f "$scratch/schema.sql" -f apps/api/prisma/guard-supplier-credentials.sql \
  -f apps/api/prisma/triggers.sql -f apps/api/prisma/add-reconciliation-close.sql \
  -f apps/api/prisma/add-wallet-ledger.sql -f apps/api/prisma/add-financial-alerts.sql \
  -f scripts/new-database-permissions.sql
psql -X -v ON_ERROR_STOP=1 -f apps/api/prisma/add-refund-indexes.sql
psql -X -v ON_ERROR_STOP=1 <<'SQL'
DO $$
BEGIN
  IF (SELECT count(*) FROM pg_index WHERE indisvalid AND indisready AND indexrelid IN (
    'public.refunds_transaction_id_idx'::regclass, 'public.refunds_order_id_idx'::regclass,
    'public.refunds_bank_proof_idx'::regclass, 'public.audit_refund_request_idx'::regclass
  )) <> 4 OR has_table_privilege('ci_runtime','public.reconciliation_closures','UPDATE,DELETE,TRUNCATE') THEN
    RAISE EXCEPTION 'Invalid refund indexes or excessive closure permissions';
  END IF;
END $$;
SQL

# Clone the pristine schema before E2E creates any fixtures. The smoke test
# verifies both target directories and refuses a non-empty restore database.
createdb --template="$PGDATABASE" botdesk_runtime_test
createdb botdesk_restore_test
runtime_password=$(openssl rand -hex 24)
RUNTIME_PASSWORD="$runtime_password" psql -X -v ON_ERROR_STOP=1 <<'SQL'
\getenv runtime_password RUNTIME_PASSWORD
ALTER ROLE ci_runtime PASSWORD :'runtime_password';
SQL

npm test
npm run test:e2e
npm run test:browser

TEST_DATABASE_URL="postgresql://$PGUSER:$PGPASSWORD@$PGHOST:$PGPORT/botdesk_runtime_test" \
  DATABASE_URL="postgresql://$PGUSER:$PGPASSWORD@$PGHOST:$PGPORT/botdesk_runtime_test" \
  RUNTIME_TEST_DATABASE_URL="postgresql://ci_runtime:$runtime_password@$PGHOST:$PGPORT/botdesk_runtime_test" \
  RESTORE_DATABASE_URL="postgresql://$PGUSER:$PGPASSWORD@$PGHOST:$PGPORT/botdesk_restore_test" \
  node scripts/smoke-runtime.cjs "$RUNNER_TEMP/api-runtime"
