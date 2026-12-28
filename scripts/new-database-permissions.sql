-- Run as the owner only after installing the fresh schema, in one transaction.
-- Supply a dedicated login created by the DBA, separate from the DDL owner.
SELECT set_config('botdesk.runtime_role', :'runtime_role', true);
DO $$
DECLARE app_role text := current_setting('botdesk.runtime_role');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=app_role AND rolcanlogin
     AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication
     AND NOT rolbypassrls AND rolname <> current_user)
     OR EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON m.member=r.oid WHERE r.rolname=app_role)
     OR EXISTS (SELECT 1 FROM pg_database WHERE datname=current_database() AND datdba=app_role::regrole)
     OR EXISTS (SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relowner=app_role::regrole)
     OR has_schema_privilege(app_role,'public','CREATE') THEN
    RAISE EXCEPTION 'Expected a dedicated, unprivileged runtime login.';
  END IF;
END $$;
ALTER TABLE referrals ADD CONSTRAINT referrals_valid_reward CHECK
  (inviter_id <> newcomer_id AND inviter_quantity BETWEEN 1 AND 100 AND newcomer_quantity BETWEEN 1 AND 100);
ALTER TABLE bots ADD CONSTRAINT bots_valid_reward_quantity CHECK
  (inviter_quantity BETWEEN 1 AND 100 AND newcomer_quantity BETWEEN 1 AND 100);
GRANT USAGE ON SCHEMA public TO :"runtime_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"runtime_role";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO :"runtime_role";
REVOKE UPDATE, DELETE, TRUNCATE ON reconciliation_closures, audit_logs, wallet_ledger, refund_settlements, usdt_refund_events FROM :"runtime_role";
REVOKE DELETE, UPDATE ON refunds FROM :"runtime_role";
GRANT UPDATE (status, approved_by_id, bank_ref_code, updated_at) ON refunds TO :"runtime_role";
REVOKE INSERT, UPDATE, DELETE ON wallet_openings FROM :"runtime_role";
REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM :"runtime_role";
