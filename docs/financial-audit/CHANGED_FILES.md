# Tệp thay đổi trong đợt rà soát

So sánh SHA-256 của cây làm việc với mốc đầu phiên để tách các thay đổi đã có sẵn. Mới hoặc cập nhật được xác định theo mốc đó, kể cả tệp chưa được Git theo dõi. Không liệt kê dependency, bản dựng và database thử nằm ngoài dự án.

Tổng cộng **85 tệp** gồm 72 tệp mã nguồn, kiểm thử, SQL và công cụ, 12 báo cáo theo yêu cầu và danh sách này. Cả 72 tệp khớp với bản sao đã dùng để kiểm tra cuối cùng.

## Prisma và PostgreSQL (5)

- [apps/api/prisma/add-financial-alerts.sql](../../apps/api/prisma/add-financial-alerts.sql) · Mới
- [apps/api/prisma/add-wallet-ledger.sql](../../apps/api/prisma/add-wallet-ledger.sql) · Mới
- [apps/api/prisma/apply-triggers.ts](../../apps/api/prisma/apply-triggers.ts) · Cập nhật
- [apps/api/prisma/schema.prisma](../../apps/api/prisma/schema.prisma) · Cập nhật
- [apps/api/prisma/verify-wallet-opening.sql](../../apps/api/prisma/verify-wallet-opening.sql) · Mới

## API và worker (36)

- [apps/api/src/modules/bots/bots.service.ts](../../apps/api/src/modules/bots/bots.service.ts) · Cập nhật
- [apps/api/src/modules/bots/recipients.controller.ts](../../apps/api/src/modules/bots/recipients.controller.ts) · Cập nhật
- [apps/api/src/modules/health/database-readiness.ts](../../apps/api/src/modules/health/database-readiness.ts) · Cập nhật
- [apps/api/src/modules/orders/fulfillment-proof.ts](../../apps/api/src/modules/orders/fulfillment-proof.ts) · Mới
- [apps/api/src/modules/orders/order-status.spec.ts](../../apps/api/src/modules/orders/order-status.spec.ts) · Cập nhật
- [apps/api/src/modules/orders/orders.controller.ts](../../apps/api/src/modules/orders/orders.controller.ts) · Cập nhật
- [apps/api/src/modules/orders/orders.service.ts](../../apps/api/src/modules/orders/orders.service.ts) · Cập nhật
- [apps/api/src/modules/orders/pending-refund.ts](../../apps/api/src/modules/orders/pending-refund.ts) · Mới
- [apps/api/src/modules/partners/partner.controller.ts](../../apps/api/src/modules/partners/partner.controller.ts) · Cập nhật
- [apps/api/src/modules/partners/partner.service.ts](../../apps/api/src/modules/partners/partner.service.ts) · Cập nhật
- [apps/api/src/modules/payments/bank-reconciliation.ts](../../apps/api/src/modules/payments/bank-reconciliation.ts) · Cập nhật
- [apps/api/src/modules/payments/binance-conflicts.ts](../../apps/api/src/modules/payments/binance-conflicts.ts) · Cập nhật
- [apps/api/src/modules/payments/binance-deposits.ts](../../apps/api/src/modules/payments/binance-deposits.ts) · Cập nhật
- [apps/api/src/modules/payments/binance-history.ts](../../apps/api/src/modules/payments/binance-history.ts) · Cập nhật
- [apps/api/src/modules/payments/commerce-summary.ts](../../apps/api/src/modules/payments/commerce-summary.ts) · Mới
- [apps/api/src/modules/payments/financial-alerts.ts](../../apps/api/src/modules/payments/financial-alerts.ts) · Mới
- [apps/api/src/modules/payments/financial-checks.ts](../../apps/api/src/modules/payments/financial-checks.ts) · Mới
- [apps/api/src/modules/payments/late-receipt.ts](../../apps/api/src/modules/payments/late-receipt.ts) · Mới
- [apps/api/src/modules/payments/order-refund.ts](../../apps/api/src/modules/payments/order-refund.ts) · Mới
- [apps/api/src/modules/payments/payment-settings.ts](../../apps/api/src/modules/payments/payment-settings.ts) · Cập nhật
- [apps/api/src/modules/payments/payment-webhook.spec.ts](../../apps/api/src/modules/payments/payment-webhook.spec.ts) · Cập nhật
- [apps/api/src/modules/payments/payments.controller.ts](../../apps/api/src/modules/payments/payments.controller.ts) · Cập nhật
- [apps/api/src/modules/payments/payments.module.ts](../../apps/api/src/modules/payments/payments.module.ts) · Cập nhật
- [apps/api/src/modules/payments/payments.service.ts](../../apps/api/src/modules/payments/payments.service.ts) · Cập nhật
- [apps/api/src/modules/payments/reconciliation.controller.ts](../../apps/api/src/modules/payments/reconciliation.controller.ts) · Cập nhật
- [apps/api/src/modules/payments/reconciliation.service.ts](../../apps/api/src/modules/payments/reconciliation.service.ts) · Cập nhật
- [apps/api/src/modules/payments/refund.controller.ts](../../apps/api/src/modules/payments/refund.controller.ts) · Cập nhật
- [apps/api/src/modules/payments/refund.service.ts](../../apps/api/src/modules/payments/refund.service.ts) · Cập nhật
- [apps/api/src/modules/payments/wallet-ledger.ts](../../apps/api/src/modules/payments/wallet-ledger.ts) · Mới
- [apps/api/src/modules/suppliers/supplier-fulfillment.ts](../../apps/api/src/modules/suppliers/supplier-fulfillment.ts) · Cập nhật
- [apps/api/src/modules/telegram/community.ts](../../apps/api/src/modules/telegram/community.ts) · Cập nhật
- [apps/api/src/modules/telegram/outbox.worker.ts](../../apps/api/src/modules/telegram/outbox.worker.ts) · Cập nhật
- [apps/api/src/modules/telegram/shop-notices.ts](../../apps/api/src/modules/telegram/shop-notices.ts) · Cập nhật
- [apps/api/src/modules/tickets/tickets.service.ts](../../apps/api/src/modules/tickets/tickets.service.ts) · Cập nhật
- [apps/api/src/modules/users/users.controller.ts](../../apps/api/src/modules/users/users.controller.ts) · Cập nhật
- [apps/api/src/modules/users/users.service.ts](../../apps/api/src/modules/users/users.service.ts) · Cập nhật

## Kiểm thử tích hợp API (12)

- [apps/api/src/test/bot-access-e2e.spec.ts](../../apps/api/src/test/bot-access-e2e.spec.ts) · Cập nhật
- [apps/api/src/test/checkout-crash-child.cjs](../../apps/api/src/test/checkout-crash-child.cjs) · Mới
- [apps/api/src/test/financial-ledger-e2e.spec.ts](../../apps/api/src/test/financial-ledger-e2e.spec.ts) · Mới
- [apps/api/src/test/financial-payments-e2e.spec.ts](../../apps/api/src/test/financial-payments-e2e.spec.ts) · Mới
- [apps/api/src/test/inventory-e2e.spec.ts](../../apps/api/src/test/inventory-e2e.spec.ts) · Cập nhật
- [apps/api/src/test/ledger-daily-e2e.spec.ts](../../apps/api/src/test/ledger-daily-e2e.spec.ts) · Cập nhật
- [apps/api/src/test/p0-concurrency-e2e.spec.ts](../../apps/api/src/test/p0-concurrency-e2e.spec.ts) · Cập nhật
- [apps/api/src/test/partner-api-e2e.spec.ts](../../apps/api/src/test/partner-api-e2e.spec.ts) · Cập nhật
- [apps/api/src/test/reconciliation-close-e2e.spec.ts](../../apps/api/src/test/reconciliation-close-e2e.spec.ts) · Cập nhật
- [apps/api/src/test/refund-e2e.spec.ts](../../apps/api/src/test/refund-e2e.spec.ts) · Cập nhật
- [apps/api/src/test/sepay-e2e.spec.ts](../../apps/api/src/test/sepay-e2e.spec.ts) · Cập nhật
- [apps/api/src/test/supplier-duplicates-e2e.spec.ts](../../apps/api/src/test/supplier-duplicates-e2e.spec.ts) · Cập nhật

## Web Admin (13)

- [apps/web/src/App.tsx](../../apps/web/src/App.tsx) · Cập nhật
- [apps/web/src/components/AdminLayout.tsx](../../apps/web/src/components/AdminLayout.tsx) · Cập nhật
- [apps/web/src/pages/BinanceDepositReview.tsx](../../apps/web/src/pages/BinanceDepositReview.tsx) · Cập nhật
- [apps/web/src/pages/DailyReconciliation.tsx](../../apps/web/src/pages/DailyReconciliation.tsx) · Cập nhật
- [apps/web/src/pages/FinancialAlertsPage.tsx](../../apps/web/src/pages/FinancialAlertsPage.tsx) · Mới
- [apps/web/src/pages/OrderRefund.tsx](../../apps/web/src/pages/OrderRefund.tsx) · Mới
- [apps/web/src/pages/OrdersPage.tsx](../../apps/web/src/pages/OrdersPage.tsx) · Cập nhật
- [apps/web/src/pages/partners/WalletDialog.tsx](../../apps/web/src/pages/partners/WalletDialog.tsx) · Cập nhật
- [apps/web/src/pages/PaymentHistoryDialog.tsx](../../apps/web/src/pages/PaymentHistoryDialog.tsx) · Cập nhật
- [apps/web/src/pages/PaymentSettingsPage.tsx](../../apps/web/src/pages/PaymentSettingsPage.tsx) · Cập nhật
- [apps/web/src/pages/RefundHistory.tsx](../../apps/web/src/pages/RefundHistory.tsx) · Cập nhật
- [apps/web/src/pages/TelegramRecipients.tsx](../../apps/web/src/pages/TelegramRecipients.tsx) · Cập nhật
- [apps/web/src/pages/UsersPage.tsx](../../apps/web/src/pages/UsersPage.tsx) · Cập nhật

## Kiểm thử trình duyệt (2)

- [apps/web/test/admin-reliability.cjs](../../apps/web/test/admin-reliability.cjs) · Cập nhật
- [apps/web/test/binance-deposits.cjs](../../apps/web/test/binance-deposits.cjs) · Cập nhật

## Công cụ cài đặt và kiểm tra (4)

- [scripts/ci-test.sh](../../scripts/ci-test.sh) · Cập nhật
- [scripts/new-database-permissions.sql](../../scripts/new-database-permissions.sql) · Cập nhật
- [scripts/restrict-evidence-permissions.sql](../../scripts/restrict-evidence-permissions.sql) · Cập nhật
- [scripts/smoke-runtime.cjs](../../scripts/smoke-runtime.cjs) · Cập nhật

## Hồ sơ kiểm toán (13)

- [docs/financial-audit/ALERT_SYSTEM.md](../../docs/financial-audit/ALERT_SYSTEM.md) · Mới
- [docs/financial-audit/CHANGED_FILES.md](../../docs/financial-audit/CHANGED_FILES.md) · Mới
- [docs/financial-audit/CRITICAL_ISSUES.md](../../docs/financial-audit/CRITICAL_ISSUES.md) · Mới
- [docs/financial-audit/DATABASE_MIGRATION.md](../../docs/financial-audit/DATABASE_MIGRATION.md) · Mới
- [docs/financial-audit/DEPLOYMENT_CHECKLIST.md](../../docs/financial-audit/DEPLOYMENT_CHECKLIST.md) · Mới
- [docs/financial-audit/FINAL_RELEASE_DECISION.md](../../docs/financial-audit/FINAL_RELEASE_DECISION.md) · Mới
- [docs/financial-audit/PAYMENT_FIXES.md](../../docs/financial-audit/PAYMENT_FIXES.md) · Mới
- [docs/financial-audit/REFUND_REVIEW.md](../../docs/financial-audit/REFUND_REVIEW.md) · Mới
- [docs/financial-audit/ROLLBACK_PLAN.md](../../docs/financial-audit/ROLLBACK_PLAN.md) · Mới
- [docs/financial-audit/SECURITY_REVIEW.md](../../docs/financial-audit/SECURITY_REVIEW.md) · Mới
- [docs/financial-audit/SYSTEM_REVIEW.md](../../docs/financial-audit/SYSTEM_REVIEW.md) · Mới
- [docs/financial-audit/TEST_RESULTS.md](../../docs/financial-audit/TEST_RESULTS.md) · Mới
- [docs/financial-audit/WALLET_LEDGER.md](../../docs/financial-audit/WALLET_LEDGER.md) · Mới
