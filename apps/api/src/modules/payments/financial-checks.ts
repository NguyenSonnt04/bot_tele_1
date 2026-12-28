import type { Prisma } from '@prisma/client';

export const checks = {
  RECEIPT_OVERUSED: ['P0', 'Biên lai bị sử dụng quá mức', 'Dừng giao, đối chiếu từng lần phân bổ và nạp ví.'],
  REFUND_OVER: ['P0', 'Hoàn vượt phần tiền có thể trả', 'Dừng chi và xác minh chứng từ từng phần.'],
  DOUBLE_CREDIT: ['P0', 'Điều chỉnh tăng gần lần nạp cùng số tiền', 'Kiểm tra sao kê và mục đích điều chỉnh. Không tự trừ ví.'],
  NEGATIVE: ['P0', 'Số dư âm', 'Tạm giữ chi tiêu và kiểm tra bút toán gần nhất.'],
  LEDGER_DRIFT: ['P0', 'Số dư hoặc chuỗi bút toán bị lệch', 'Đối chiếu sổ gốc, số dư đầu kỳ và tất cả thay đổi.'],
  BINANCE_CLAIM: ['P0', 'Nhiều yêu cầu cùng mã Binance', 'Giữ giao hàng và yêu cầu chứng cứ người chuyển độc lập.'],
  DELIVERY_PROOF: ['P0', 'Đơn đã giao thiếu bằng chứng thanh toán', 'So biên lai, bút toán và nhật ký giao hàng.'],
  WRONG_DESTINATION: ['P1', 'Nguồn hoặc tài khoản nhận cần xác minh', 'Kiểm tra cấu hình và chứng từ gốc của kênh.'],
  BANK_HOLD: ['P1', 'Báo cáo ngân hàng bị giữ', 'Đối chiếu mã nguồn và thời gian với sao kê.'],
  PAID_WAITING: ['P1', 'Đã thu đủ nhưng chưa giao', 'Kiểm tra kho, lệnh giao và kết quả lần gửi trước.'],
  UNASSIGNED: ['P1', 'Khoản thu chưa xác định người nhận', 'Đối chiếu nội dung, đơn và phiếu hoàn trước khi ghép.'],
  LATE: ['P1', 'Tiền đến muộn hoặc sau chốt kỳ', 'Kiểm tra quyền nhận hàng và lập điều chỉnh ở kỳ mở.'],
  DEPOSIT_WAITING: ['P1', 'Khoản nạp chưa ghi có', 'Kiểm tra ví và mã biên lai trước khi cộng từ lịch sử.'],
  STOCK: ['P1', 'Bộ đếm kho lệch tài khoản', 'Kiểm kê từng trạng thái, cách ly hàng đã xuất.'],
  SUPPLIER: ['P1', 'Nhà cung cấp chưa xác nhận kết quả', 'Tra cứu lần mua cũ trước khi đặt lại.'],
  WORKER: ['P1', 'Tác vụ lỗi hoặc treo', 'Xem trạng thái gửi, tránh tạo lần giao thứ hai.'],
  SOURCE_IDLE: ['P2', 'Kênh tự động chưa có dữ liệu trong 24 giờ', 'Kiểm tra kết nối webhook và polling. Kênh có thể đang ít giao dịch.'],
  SOURCE_ERROR: ['P1', 'Đồng bộ ngân hàng báo lỗi', 'Kiểm tra kết nối, quyền đọc và lần đồng bộ gần nhất.'],
  REPEATED_EDIT: ['P1', 'Nhiều lần sửa cùng ví trong một giờ', 'So sánh chứng từ và xác nhận với người thực hiện.'],
  OPENING: ['P2', 'Chưa xác minh số dư đầu kỳ', 'Đối chiếu với bản sao lưu và sao kê trước khi chốt.'],
} as const;

export type Finding = { code: keyof typeof checks; ref: string; at: Date; amount: string | null };

export function financialChecks(tx: Prisma.TransactionClient, botId: bigint) {
  return tx.$queryRaw<Finding[]>`
    WITH incoming AS (
      SELECT t.*, d.bot_user_id, d.amount_vnd credited, a.used, r.returned, r.unassigned, r.invalid
      FROM payment_transactions t
      LEFT JOIN wallet_deposits d ON d.transaction_id=t.id
      CROSS JOIN LATERAL (
        SELECT coalesce(sum(allocated_vnd),0) used FROM payment_allocations WHERE transaction_id=t.id
      ) a CROSS JOIN LATERAL (
        SELECT coalesce(sum(f.amount_vnd),0) returned,
          coalesce(sum(f.amount_vnd) FILTER (WHERE f.order_id IS NULL),0) unassigned,
          bool_or(f.order_id IS NOT NULL AND f.total > coalesce((SELECT sum(allocated_vnd) FROM payment_allocations
            WHERE transaction_id=t.id AND order_id=f.order_id),0)) invalid
        FROM (SELECT order_id, amount_vnd, sum(amount_vnd) OVER (PARTITION BY order_id) total
          FROM refunds WHERE transaction_id=t.id AND status <> 'REJECTED') f
      ) r WHERE t.bot_id=${botId} AND t.direction='IN'
    ), entries AS (
      SELECT *, coalesce('U'||bot_user_id,'P'||partner_id) wallet FROM wallet_ledger WHERE bot_id=${botId}
    ), chain AS (
      SELECT *, lag(after_vnd) OVER (PARTITION BY wallet ORDER BY id) prior,
        row_number() OVER (PARTITION BY wallet ORDER BY id DESC) pos FROM entries
    ), wallets AS (
      SELECT 'U'||id wallet, points_balance balance, last_seen_at stamp FROM bot_users WHERE bot_id=${botId}
      UNION ALL SELECT 'P'||id,wallet_balance_vnd,updated_at FROM partner_accounts
        WHERE bot_id=${botId} AND bot_user_id IS NULL
    ), changes AS (
      SELECT id,created_at,delta_vnd,actor_id,wallet,lag(created_at,2) OVER (PARTITION BY wallet,actor_id ORDER BY id) earlier
      FROM entries WHERE kind IN ('GIFT','ADJUSTMENT')
    ), counts AS (
      SELECT p.id,p.updated_at,p.available_count,p.reserved_count,p.sold_count,p.defective_count,p.warranty_replaced_count,
        count(a.id) FILTER (WHERE a.status='AVAILABLE') available, count(a.id) FILTER (WHERE a.status='SOLD') sold,
        count(a.id) FILTER (WHERE a.status='RESERVED') reserved, count(a.id) FILTER (WHERE a.status='DEFECTIVE') defective,
        count(a.id) FILTER (WHERE a.status='WARRANTY_REPLACED') replaced
      FROM products p LEFT JOIN product_accounts a ON a.product_id=p.id WHERE p.bot_id=${botId} GROUP BY p.id
    ), flags(code,ref,stamp,risk) AS (
      SELECT 'RECEIPT_OVERUSED','T'||id,created_at,amount_vnd FROM incoming
        WHERE used + coalesce(credited,0) > amount_vnd OR (credited IS NOT NULL AND used > 0)
      UNION ALL SELECT 'REFUND_OVER','T'||id,created_at,amount_vnd FROM incoming WHERE returned>0 AND
        (returned>amount_vnd OR unassigned+used+coalesce(credited,0)>amount_vnd OR invalid OR credited IS NOT NULL)
      UNION ALL SELECT 'DOUBLE_CREDIT','T'||t.id,t.created_at,t.amount_vnd FROM incoming t WHERE EXISTS (
        SELECT 1 FROM entries e WHERE e.bot_user_id=t.bot_user_id AND e.delta_vnd=t.amount_vnd AND e.kind='ADJUSTMENT'
          AND e.created_at BETWEEN t.created_at-interval '24 hours' AND t.created_at+interval '24 hours'
        UNION ALL SELECT 1 FROM audit_logs a JOIN bot_users u ON u.id::text=a.target_id AND u.bot_id=a.bot_id
          WHERE a.bot_id=${botId} AND a.target_type='bot_users' AND a.action='BOT_USER_UPDATE'
          AND (u.id=t.bot_user_id OR upper(btrim(t.transfer_content)) ~ ('^NAP[[:space:]]*'||u.telegram_user_id||'$'))
          AND a.created_at BETWEEN t.created_at-interval '24 hours' AND t.created_at+interval '24 hours'
          AND CASE WHEN a.metadata_redacted->>'pointsBalance' ~ '^[0-9]{1,19}$' AND a.metadata_redacted->>'expectedBalance' ~ '^[0-9]{1,19}$'
            THEN (a.metadata_redacted->>'pointsBalance')::numeric-(a.metadata_redacted->>'expectedBalance')::numeric=t.amount_vnd ELSE false END)
      UNION ALL SELECT 'NEGATIVE',wallet,stamp,balance FROM wallets WHERE balance<0
      UNION ALL SELECT 'LEDGER_DRIFT',e.wallet,e.created_at,
        CASE WHEN pos=1 AND w.balance IS DISTINCT FROM e.after_vnd THEN abs(w.balance::numeric-e.after_vnd)
             ELSE abs(e.prior::numeric-e.before_vnd) END FROM chain e LEFT JOIN wallets w USING(wallet)
        WHERE (pos=1 AND w.balance IS DISTINCT FROM e.after_vnd) OR (prior IS NOT NULL AND prior<>before_vnd)
      UNION ALL SELECT 'OPENING',w.wallet,w.stamp,w.balance FROM wallets w LEFT JOIN chain c ON c.wallet=w.wallet AND c.prior IS NULL
        WHERE ((c.id IS NULL AND w.balance<>0) OR c.before_vnd<>0) AND NOT EXISTS (
          SELECT 1 FROM wallet_openings v WHERE v.bot_id=${botId} AND v.amount_vnd=coalesce(c.before_vnd,w.balance)
          AND w.wallet=CASE WHEN v.wallet_id>0 THEN 'U'||v.wallet_id ELSE 'P'||(-v.wallet_id) END)
      UNION ALL SELECT 'BINANCE_CLAIM','D'||d.id,d.created_at,d.amount_vnd FROM wallet_deposits d JOIN bot_users u ON u.id=d.bot_user_id
        WHERE u.bot_id=${botId} AND d.binance_json IS NOT NULL AND d.reference IS NOT NULL AND d.transaction_id IS NULL
        AND (EXISTS (SELECT 1 FROM wallet_deposits d2 WHERE d.id<>d2.id AND upper(d2.reference)=upper(d.reference)
          AND d2.binance_json IS NOT NULL) OR EXISTS (SELECT 1 FROM payment_transactions b WHERE b.provider='BINANCE'
          AND upper(split_part(b.provider_tx_id,':',2))=upper(d.reference)))
      UNION ALL SELECT 'WRONG_DESTINATION','T'||t.id,t.created_at,t.amount_vnd FROM incoming t
        JOIN payment_channels c ON c.id=t.channel_id WHERE t.raw_payload_json#>>'{__botdeskBankReviewV1,sourceMismatch}'='true'
        OR (t.provider='THUEAPIBANK' AND nullif(upper(btrim(t.raw_payload_json->>'accountNumber')),'')<>upper(c.account_number))
      UNION ALL SELECT CASE WHEN metadata_redacted->>'reason'='DESTINATION' THEN 'WRONG_DESTINATION' ELSE 'BANK_HOLD' END,
        'A'||id,created_at,CASE WHEN metadata_redacted->>'amountVnd' ~ '^[0-9]{1,19}$' THEN (metadata_redacted->>'amountVnd')::numeric END
        FROM audit_logs WHERE bot_id=${botId} AND action='BANK_REPORT_HELD'
      UNION ALL SELECT 'PAID_WAITING','O'||o.id,o.updated_at,o.total_vnd FROM orders o WHERE o.bot_id=${botId}
        AND o.status NOT IN ('DELIVERED','REFUNDED') AND (o.status='EXCEPTION' OR o.updated_at<now()-interval '10 minutes')
        AND (o.paid_at IS NOT NULL OR o.total_vnd<=(SELECT sum(allocated_vnd) FROM payment_allocations WHERE order_id=o.id))
      UNION ALL SELECT 'DELIVERY_PROOF','O'||o.id,o.updated_at,o.total_vnd FROM orders o WHERE o.bot_id=${botId}
        AND o.status='DELIVERED' AND (o.paid_at IS NULL OR
          (o.payment_method='POINTS' AND NOT EXISTS (SELECT 1 FROM entries WHERE order_id=o.id AND delta_vnd=-o.total_vnd))
          OR (o.payment_method IN ('BINANCE_USDT','BANK_TRANSFER') AND o.total_vnd<>coalesce((
            SELECT sum(a.allocated_vnd) FROM payment_allocations a JOIN incoming i ON i.id=a.transaction_id WHERE a.order_id=o.id
              AND i.match_status<>'DUPLICATE' AND ((o.payment_method='BINANCE_USDT' AND i.provider='BINANCE' AND i.raw_payload_json->>'verified'='true')
                OR (o.payment_method='BANK_TRANSFER' AND i.provider IN ('BANK','SEPAY','PAY2S','THUEAPIBANK')))),0)))
      UNION ALL SELECT CASE WHEN upper(btrim(transfer_content)) ~ '^NAP[[:space:]]*[0-9]+' THEN 'DEPOSIT_WAITING' ELSE 'UNASSIGNED' END,
        'T'||id,created_at,amount_vnd-used-unassigned FROM incoming WHERE credited IS NULL AND match_status<>'DUPLICATE'
        AND used+unassigned<amount_vnd AND created_at<now()-interval '5 minutes'
      UNION ALL SELECT 'LATE','T'||t.id,t.created_at,t.amount_vnd FROM incoming t WHERE t.match_status='LATE_EXPIRED' OR
        (t.provider IN ('BANK','SEPAY','PAY2S','THUEAPIBANK') AND t.match_status<>'DUPLICATE' AND
         (t.occurred_at+interval '7 hours')::date <= (SELECT max(period_date) FROM reconciliation_closures WHERE bot_id=${botId})
         AND NOT EXISTS (SELECT 1 FROM reconciliation_closures c, LATERAL jsonb_array_elements(c.snapshot->'lines') l
           WHERE c.bot_id=${botId} AND l->>'transactionId'=t.id::text))
      UNION ALL SELECT 'STOCK','PDT'||id,updated_at,NULL FROM counts WHERE
        (available,reserved,sold,defective,replaced)<>(available_count,reserved_count,sold_count,defective_count,warranty_replaced_count)
      UNION ALL SELECT 'SUPPLIER','O'||o.id,o.updated_at,o.total_vnd FROM orders o JOIN supplier_purchases s ON s.order_id=o.id
        WHERE o.bot_id=${botId} AND (s.status='REVIEW' OR (s.status='QUEUED' AND o.status='PAID'
          AND coalesce(s.requested_at,o.updated_at)<now()-interval '10 minutes'))
      UNION ALL SELECT 'WORKER','J'||id,updated_at,NULL FROM job_outbox WHERE bot_id=${botId} AND (status='FAILED'
        OR (status='PROCESSING' AND updated_at<now()-interval '10 minutes') OR (status='PENDING' AND next_run_at<now()-interval '10 minutes'))
      UNION ALL SELECT 'SOURCE_IDLE','C'||c.id,c.updated_at,NULL FROM payment_channels c WHERE c.bot_id=${botId}
        AND c.is_active AND c.provider IN ('SEPAY','PAY2S','THUEAPIBANK') AND c.updated_at<now()-interval '24 hours'
        AND NOT EXISTS (SELECT 1 FROM payment_transactions t WHERE t.channel_id=c.id AND t.created_at>=now()-interval '24 hours')
      UNION ALL SELECT 'SOURCE_ERROR','A'||id,created_at,NULL FROM audit_logs WHERE bot_id=${botId}
        AND action='BANK_POLL_FAILED' AND created_at>now()-interval '1 hour'
      UNION ALL SELECT 'REPEATED_EDIT','L'||id,created_at,delta_vnd FROM changes WHERE created_at-earlier <= interval '1 hour'
    )
    SELECT DISTINCT ON (code,ref) code,ref,stamp AS "at",risk::text amount FROM flags ORDER BY code,ref,stamp DESC`;
}
