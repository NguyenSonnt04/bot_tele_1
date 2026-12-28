-- Existing databases: psql -X -v ON_ERROR_STOP=1 (no -1). Check for invalid
-- or conflicting index definitions before running and verify all four after.
CREATE INDEX CONCURRENTLY IF NOT EXISTS refunds_transaction_id_idx ON public.refunds(transaction_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS refunds_order_id_idx ON public.refunds(order_id);
CREATE INDEX CONCURRENTLY IF NOT EXISTS refunds_bank_proof_idx
  ON public.refunds (upper(btrim(bank_ref_code))) WHERE status <> 'REJECTED';
CREATE INDEX CONCURRENTLY IF NOT EXISTS audit_refund_request_idx
  ON public.audit_logs (bot_id, (metadata_redacted->>'requestId'))
  WHERE action = 'REFUND_REQUEST' AND target_type = 'refunds';
