# Nhật ký tổng kiểm tra BotDesk

> **Cập nhật 25/12/2026** — Xem [quyết định phát hành mới nhất](RELEASE_DECISION.md). Các số liệu bên dưới ghi nhận vòng audit đầu. Vòng tiếp theo đã đóng O5 trong mã, còn 6 mục mở, 335 ca kiểm thử đạt. Chưa cho phép vận hành thật.

Mốc bắt đầu 23/12/2026, giờ Việt Nam. HEAD ở main, có 12 tệp đã chỉnh và 3 tệp chưa theo dõi. Giữ riêng bản sao đầu kỳ để so sánh, không đưa cấu hình vận hành vào bản sao.

- [x] 1. Lập bản đồ 16 thư mục nghiệp vụ API, shared, web, scripts, Prisma và 12 tài liệu gốc. Đọc yêu cầu an toàn dữ liệu và đối chiếu T01–T30.
- [x] 2. Baseline. Đã xác minh cụm riêng, Prisma, build, 155 unit, 4 Playwright, 127 E2E sau khi bổ sung CHECK bằng prepare-referrals.
- [x] 3. Review luồng thanh toán, kho/nguồn, bot, web và vận hành.
- [x] 4. Sửa P0/P1 và kiểm tra hồi quy.
- [x] 5. Sửa P2/P3 có căn cứ.
- [x] 6. Đo truy vấn và xem lại index.
- [x] 7. UX Web Admin, shop và Telegram.
- [x] 8. Chạy regression, thử backup và restore.
- [x] 9. Review chéo diff và kết quả.
- [x] 10. Chốt báo cáo, roadmap và điều kiện vận hành.

Tách nhóm review theo payments, fulfillment, web. Nhóm tích hợp phụ trách bảo hành, Telegram, quyền, DB, kiểm thử và vận hành. Không chạy launcher mặc định. Mọi thay đổi liên quan tiền đều cần bằng chứng từ DB thử.

Hai đợt chạy mã cũ với test bổ sung cho kết quả 10/67 và 3/15 ca thất bại như dự kiến. Sau sửa đợt đầu 139/139. Đợt kế tiếp 142/143 do fixture bot phụ còn tồn tại. Đã cô lập fixture, kiểm tra lại trong vòng tổng.

Vòng tích hợp đạt 165 unit, 146 E2E, 18 Playwright. Đo truy vấn 200.000 dòng, nhập 100/1.000/5.000 thành viên, phục hồi backup sang botdesk_restore_test. Đã bổ sung kiểm tra chéo số dư đầu kỳ và nút Telegram cũ. Chạy lại trên botdesk_e2e_final.

## Chốt vòng kiểm tra

- Giai đoạn 9. Rà độc lập lại phần giao hàng, điều kiện phát hành và ma trận. Bổ sung dấu trước khi chuyển thông tin hàng cho Telegram, khóa theo lượt nhận việc và hai ca T46. Build cuối đạt, 165 unit và 148 E2E đạt. Web không đổi từ lần đạt 18/18. TypeScript hai workspace và Prisma validate đạt.
- Giai đoạn 10. Hoàn tất tám báo cáo, bổ sung T31–T46, thử 13/13 dấu hiệu sai lệch và kiểm 13 số 0 sau rollback. Đã đối chiếu hash tệp ứng dụng và packages với bản chạy thử, không có khác biệt. Xác minh đúng cụm PostgreSQL tạm rồi dừng, pg_ctl xác nhận không còn chạy. Không tác động cụm mặc định, không push hoặc deploy.
- Kết luận NO-GO cho tiền thật. Xem SYSTEM_AUDIT.md về phạm vi và thang điểm, BUGS_AND_FIXES.md về 7 mục mở, TEST_REPORT.md về các bước còn thiếu. Các mục chưa nghiệm thu không được coi là hoàn tất chỉ vì đã xong vòng rà soát.
- Đã đối chiếu báo cáo PROJECT_REVIEW_REPORT và biên bản hai P0. Dùng lại test cho tranh kho, bảo hành, phạm vi bot, tiền thiếu, nguồn trùng và guard DB. Bổ sung kiểm đổi phiên tab. Chưa có bằng chứng đóng sự cố dữ liệu và bí mật từ phiên cũ.

## Danh mục thay đổi so với bản đầu kỳ

66 tệp có nội dung khác hoặc mới, gồm 55 tệp thuộc apps, 9 tài liệu dưới docs, README và một script SQL. Dùng so sánh nội dung với bản sao đầu kỳ, không lấy mọi thay đổi so với HEAD làm công của đợt này. Các tệp người dùng đang chỉnh nhưng không đổi thêm không nằm trong danh sách.

- [apps/api/prisma/add-payment-search-index.sql](../../apps/api/prisma/add-payment-search-index.sql)
- [apps/api/prisma/schema.prisma](../../apps/api/prisma/schema.prisma)
- [apps/api/src/app.module.ts](../../apps/api/src/app.module.ts)
- [apps/api/src/main.ts](../../apps/api/src/main.ts)
- [apps/api/src/modules/auth/auth.controller.spec.ts](../../apps/api/src/modules/auth/auth.controller.spec.ts)
- [apps/api/src/modules/auth/auth.controller.ts](../../apps/api/src/modules/auth/auth.controller.ts)
- [apps/api/src/modules/bots/bots.service.ts](../../apps/api/src/modules/bots/bots.service.ts)
- [apps/api/src/modules/bots/recipients.controller.ts](../../apps/api/src/modules/bots/recipients.controller.ts)
- [apps/api/src/modules/health/health.controller.ts](../../apps/api/src/modules/health/health.controller.ts)
- [apps/api/src/modules/operations/operations.service.ts](../../apps/api/src/modules/operations/operations.service.ts)
- [apps/api/src/modules/orders/orders.service.ts](../../apps/api/src/modules/orders/orders.service.ts)
- [apps/api/src/modules/partners/partner-docs.ts](../../apps/api/src/modules/partners/partner-docs.ts)
- [apps/api/src/modules/partners/partner-report.ts](../../apps/api/src/modules/partners/partner-report.ts)
- [apps/api/src/modules/partners/partner.controller.ts](../../apps/api/src/modules/partners/partner.controller.ts)
- [apps/api/src/modules/partners/partner.service.ts](../../apps/api/src/modules/partners/partner.service.ts)
- [apps/api/src/modules/payments/bank-reconciliation.ts](../../apps/api/src/modules/payments/bank-reconciliation.ts)
- [apps/api/src/modules/payments/deposit-amount.spec.ts](../../apps/api/src/modules/payments/deposit-amount.spec.ts)
- [apps/api/src/modules/payments/payment-settings.ts](../../apps/api/src/modules/payments/payment-settings.ts)
- [apps/api/src/modules/payments/payment-webhook.spec.ts](../../apps/api/src/modules/payments/payment-webhook.spec.ts)
- [apps/api/src/modules/payments/payments.service.ts](../../apps/api/src/modules/payments/payments.service.ts)
- [apps/api/src/modules/payments/shop.service.ts](../../apps/api/src/modules/payments/shop.service.ts)
- [apps/api/src/modules/products/products.service.ts](../../apps/api/src/modules/products/products.service.ts)
- [apps/api/src/modules/suppliers/supplier-api.spec.ts](../../apps/api/src/modules/suppliers/supplier-api.spec.ts)
- [apps/api/src/modules/suppliers/supplier-api.ts](../../apps/api/src/modules/suppliers/supplier-api.ts)
- [apps/api/src/modules/suppliers/supplier-credentials.ts](../../apps/api/src/modules/suppliers/supplier-credentials.ts)
- [apps/api/src/modules/suppliers/supplier-fulfillment.ts](../../apps/api/src/modules/suppliers/supplier-fulfillment.ts)
- [apps/api/src/modules/telegram/community.ts](../../apps/api/src/modules/telegram/community.ts)
- [apps/api/src/modules/telegram/outbox.worker.ts](../../apps/api/src/modules/telegram/outbox.worker.ts)
- [apps/api/src/modules/telegram/telegram-manager.service.ts](../../apps/api/src/modules/telegram/telegram-manager.service.ts)
- [apps/api/src/modules/telegram/telegram.builder.ts](../../apps/api/src/modules/telegram/telegram.builder.ts)
- [apps/api/src/modules/tickets/tickets.service.ts](../../apps/api/src/modules/tickets/tickets.service.ts)
- [apps/api/src/modules/users/users.service.ts](../../apps/api/src/modules/users/users.service.ts)
- [apps/api/src/test/bot-access-e2e.spec.ts](../../apps/api/src/test/bot-access-e2e.spec.ts)
- [apps/api/src/test/community-e2e.spec.ts](../../apps/api/src/test/community-e2e.spec.ts)
- [apps/api/src/test/inventory-e2e.spec.ts](../../apps/api/src/test/inventory-e2e.spec.ts)
- [apps/api/src/test/p0-concurrency-e2e.spec.ts](../../apps/api/src/test/p0-concurrency-e2e.spec.ts)
- [apps/api/src/test/partner-api-e2e.spec.ts](../../apps/api/src/test/partner-api-e2e.spec.ts)
- [apps/api/src/test/payment-history-e2e.spec.ts](../../apps/api/src/test/payment-history-e2e.spec.ts)
- [apps/api/src/test/sepay-e2e.spec.ts](../../apps/api/src/test/sepay-e2e.spec.ts)
- [apps/api/src/test/suppliers-e2e.spec.ts](../../apps/api/src/test/suppliers-e2e.spec.ts)
- [apps/api/vitest.e2e.config.ts](../../apps/api/vitest.e2e.config.ts)
- [apps/web/src/App.tsx](../../apps/web/src/App.tsx)
- [apps/web/src/components/ui.tsx](../../apps/web/src/components/ui.tsx)
- [apps/web/src/lib/queryCache.ts](../../apps/web/src/lib/queryCache.ts)
- [apps/web/src/pages/AccountActivityPage.tsx](../../apps/web/src/pages/AccountActivityPage.tsx)
- [apps/web/src/pages/AccountProfilePage.tsx](../../apps/web/src/pages/AccountProfilePage.tsx)
- [apps/web/src/pages/AccountSubscriptionPage.tsx](../../apps/web/src/pages/AccountSubscriptionPage.tsx)
- [apps/web/src/pages/BroadcastPage.tsx](../../apps/web/src/pages/BroadcastPage.tsx)
- [apps/web/src/pages/CategoriesPage.tsx](../../apps/web/src/pages/CategoriesPage.tsx)
- [apps/web/src/pages/LoginPage.tsx](../../apps/web/src/pages/LoginPage.tsx)
- [apps/web/src/pages/ShopPage.tsx](../../apps/web/src/pages/ShopPage.tsx)
- [apps/web/src/pages/TelegramRecipients.tsx](../../apps/web/src/pages/TelegramRecipients.tsx)
- [apps/web/src/pages/TicketsPage.tsx](../../apps/web/src/pages/TicketsPage.tsx)
- [apps/web/src/pages/UsersPage.tsx](../../apps/web/src/pages/UsersPage.tsx)
- [apps/web/test/admin-reliability.cjs](../../apps/web/test/admin-reliability.cjs)
- [docs/04-nghiem-thu.md](../../docs/04-nghiem-thu.md)
- [docs/full-audit/AUDIT_PROGRESS.md](../../docs/full-audit/AUDIT_PROGRESS.md)
- [docs/full-audit/BUGS_AND_FIXES.md](../../docs/full-audit/BUGS_AND_FIXES.md)
- [docs/full-audit/DEPLOYMENT_CHECKLIST.md](../../docs/full-audit/DEPLOYMENT_CHECKLIST.md)
- [docs/full-audit/PERFORMANCE_REPORT.md](../../docs/full-audit/PERFORMANCE_REPORT.md)
- [docs/full-audit/SECURITY_REVIEW.md](../../docs/full-audit/SECURITY_REVIEW.md)
- [docs/full-audit/SYSTEM_AUDIT.md](../../docs/full-audit/SYSTEM_AUDIT.md)
- [docs/full-audit/TEST_REPORT.md](../../docs/full-audit/TEST_REPORT.md)
- [docs/full-audit/UPGRADE_ROADMAP.md](../../docs/full-audit/UPGRADE_ROADMAP.md)
- [README.md](../../README.md)
- [scripts/reconciliation-check.sql](../../scripts/reconciliation-check.sql)
