-- psql -X -1 -v ON_ERROR_STOP=1 -v expected_database=... -v runtime_role=...
-- Existing schema only. Save current ACLs and drain previous workers first.
SELECT set_config('botdesk.expected_database', :'expected_database', true);
SELECT set_config('botdesk.runtime_role', :'runtime_role', true);
DO $$
DECLARE app_role text := current_setting('botdesk.runtime_role');
BEGIN
  IF current_database() <> current_setting('botdesk.expected_database')
     OR current_database() IN ('postgres','template0','template1')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=app_role AND rolcanlogin
       AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication
       AND NOT rolbypassrls AND rolname <> current_user)
     OR has_schema_privilege(app_role,'public','CREATE')
     OR EXISTS (SELECT 1 FROM pg_auth_members WHERE member=app_role::regrole)
     OR EXISTS (SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relowner=app_role::regrole)
  THEN RAISE EXCEPTION 'Expected verified database and dedicated non-owner login'; END IF;
END $$;
GRANT SELECT ON public.wallet_openings TO :"runtime_role";
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.wallet_openings FROM :"runtime_role";
GRANT SELECT, INSERT ON public.wallet_ledger, public.refund_settlements, public.usdt_refund_events TO :"runtime_role";
GRANT USAGE, SELECT ON public.wallet_ledger_id_seq, public.usdt_refund_events_id_seq TO :"runtime_role";
REVOKE UPDATE, DELETE, TRUNCATE ON public.reconciliation_closures, public.audit_logs, public.wallet_ledger, public.refund_settlements, public.usdt_refund_events FROM :"runtime_role";
REVOKE DELETE, UPDATE, TRUNCATE ON public.refunds FROM :"runtime_role";
GRANT UPDATE (status, approved_by_id, bank_ref_code, updated_at) ON public.refunds TO :"runtime_role";
DO $$
DECLARE app_role text := current_setting('botdesk.runtime_role');
BEGIN
  IF has_table_privilege(app_role,'public.refunds','DELETE,TRUNCATE,UPDATE')
     OR has_table_privilege(app_role,'public.audit_logs','DELETE,TRUNCATE,UPDATE')
     OR has_table_privilege(app_role,'public.reconciliation_closures','DELETE,TRUNCATE,UPDATE')
     OR has_column_privilege(app_role,'public.refunds','amount_vnd','UPDATE')
  THEN RAISE EXCEPTION 'Inherited evidence permissions remain, review grants'; END IF;
END $$;
