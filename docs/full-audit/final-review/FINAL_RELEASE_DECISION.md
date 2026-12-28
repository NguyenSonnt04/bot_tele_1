# Quyết định phát hành BotDesk ngày 26/12/2026

**NO-GO cho production.** Hai P0 vận hành ngày 22/12 còn mở. Chưa có biên bản xác nhận phạm vi ảnh hưởng dữ liệu và thu hồi thông tin truy cập. Chưa triển khai, mở bán, push hoặc tác động hệ thống thật.

| Phạm vi | Kết luận | Căn cứ |
|---|---|---|
| Mã nguồn | Hoàn thành các sửa lỗi đã xác định trong phạm vi kiểm thử | Xử lý 18/20 nhóm. Không còn P0 hoặc P1 đã biết có thể khép lại chỉ bằng sửa mã trong vòng này |
| QA cách ly | Đạt | Build, hai dự án TypeScript, 392/392 ca, chạy lặp, API đóng gói, HTTP, phục hồi và thử sai cấu hình |
| Vận hành thật | **NO-GO** | Cần đóng O1, O2 và hoàn thành các điều kiện vận hành dưới đây |

## Phát hiện và kiểm thử

[Sổ lỗi](BUGS_AND_FIXES.md) đếm theo nguyên nhân, gồm cả sự cố chuyển tiếp. P0 có 6 nhóm, đã sửa 4, còn 2. P1 sửa 8/8. P2 sửa 6/6. Không tính mỗi ca thất bại hoặc mỗi dependency thành một lỗi riêng.

| Chỉ tiêu | Mốc trước | Nghiệm thu |
|---|---:|---:|
| Unit | 165/165 | 171/171 |
| E2E | 154/154 | 189/189 |
| Trình duyệt | 20/24 | 32/32 |
| **Tổng** | **339/343** | **392/392, 0 bỏ qua** |
| npm audit toàn dự án | 9 | 0 |
| npm audit gói API | 0 | 0 |

Chạy lại 117 ca E2E nhạy với tranh chấp và 32 ca trình duyệt đều đạt. Trên API độc lập dùng quyền DB giới hạn, ca hoàn 10.000đ sai nguồn bị chặn, POST trả 409 và không ghi kỳ. Hai lần chốt đồng thời chỉ tạo một kỳ. D1 giữ nguyên sau khi D2 ghi hoàn và ghép muộn. Phiên đã thu hồi vẫn bị từ chối sau khởi động lại. Bản khôi phục giữ nguyên chứng từ và kỳ chốt. [Kết quả, ngoại lệ và SHA-256 của hai gói QA](TEST_RESULTS.md).

## Tệp và thay đổi quan trọng

- [RefundService](../../../apps/api/src/modules/payments/refund.service.ts), [RefundController](../../../apps/api/src/modules/payments/refund.controller.ts), payments.module.ts, payments.service.ts và [RefundHistory](../../../apps/web/src/pages/RefundHistory.tsx) thực thi quyền theo bot, tách người lập và duyệt, kiểm BigInt, chống trùng và ghi audit. [Quy tắc chứng từ](PAYMENT_AND_REFUND.md) không kích hoạt chuyển tiền hoặc cộng ví.
- [ReconciliationService](../../../apps/api/src/modules/payments/reconciliation.service.ts), bank-reconciliation.ts, [DailyReconciliation](../../../apps/web/src/pages/DailyReconciliation.tsx) và SQL bảo vệ kỳ chốt. [Đối soát](RECONCILIATION.md) tách số dư chưa gán thực khỏi tiền treo kế toán. Tồn kho ghi nhận lúc chốt.
- [TicketsPage](../../../apps/web/src/pages/TicketsPage.tsx), ticket-id.ts, admin-switch.cjs và admin-reliability.cjs bảo vệ nháp, gửi lặp và phản hồi muộn. [TemplateHistory](../../../apps/web/src/pages/TemplateHistory.tsx) cho so sánh và phục hồi mẫu. Tùy chọn thông báo tách theo tài khoản trên máy.
- [Kiểm quyền DB](../../../apps/api/src/modules/health/database-readiness.ts), [SQL giới hạn quyền](../../../scripts/restrict-evidence-permissions.sql), luồng xác thực, quản trị nhân viên, bảo vệ audit, package-lock.json và cấu hình Nest CLI. [Báo cáo bảo mật](SECURITY_REPORT.md) ghi rõ thay đổi và giới hạn.
- [Workflow](../../../.github/workflows/verify.yml), [CI cách ly](../../../scripts/ci-test.sh), [đóng gói](../../../scripts/package-api-runtime.mjs), [smoke](../../../scripts/smoke-runtime.cjs) và [xác minh phục hồi](../../../scripts/verify-restore.cjs). Dùng [kế hoạch SQL](DATABASE_MIGRATION.md) và [quay lui](ROLLBACK_PLAN.md) khi chuẩn bị môi trường đích.

## Bằng chứng bắt buộc trước khi xét lại

1. **O1 – chủ dữ liệu, DBA và kế toán.** Đối chiếu backup, nhật ký và nguồn độc lập để xác định ảnh hưởng của lượt thử 22/12 hoặc chứng minh đích hoàn toàn độc lập. Chưa kết luận mất dữ liệu. Lưu quyết định xử lý và chữ ký theo [biên bản sự cố](../../nghiem-thu-hai-p0-2026-12-22.md).
2. **O2 – quản trị bảo mật.** Khoanh vùng thông tin đã lộ, kiểm nơi dùng chung, thu hồi, xác minh hiệu lực và kiểm soát bản ghi. Phê duyệt kế hoạch khóa theo phiên bản, thử phục hồi và kiểm dấu nhận diện. Không tự thay khóa mã hóa hay pepper trên dữ liệu hiện hữu.
3. **Kế toán và chủ sản phẩm.** Duyệt hoàn trọn từng phần đủ điều kiện, cùng mã chi chỉ trên các phần khác nhau của cùng biên lai trong cùng ngày Việt Nam, hạch toán ngày duyệt UTC+7 và ngoại lệ sai ngày. Đối chiếu sao kê độc lập, chứng từ lịch sử và kỳ cũ thiếu chi tiết. Không suy ra tồn nửa đêm từ ảnh lúc chốt.
4. **Vận hành và tích hợp.** Chạy CI trên máy đích tương ứng, kiểm gói, grants, proxy, CORS, log, giám sát, bí mật, backup và RPO/RTO. Thử tải dài, dừng có kiểm soát, nhiều worker và sandbox được phép. Cần kiểm tương thích client cũ, đặc biệt requestId và cờ boolean. Chưa gửi Telegram, gọi nhà cung cấp hoặc thực hiện giao dịch thật.

Lịch sử mẫu chỉ có từ các lần chỉnh sửa mới và hiển thị tối đa 20 bản gần nhất. Tùy chọn thông báo chưa điều phối gửi đa thiết bị. Việc gửi lặp của client ticket cũ thiếu requestId và kết quả bên ngoài chưa rõ vẫn cần người kiểm tra. Xem [việc còn mở](REMAINING_TASKS.md), [hiệu năng](PERFORMANCE_REPORT.md), [nhật ký](PROGRESS.md) và [checklist phát hành](DEPLOYMENT_CHECKLIST.md). Chỉ xét lại khi có bằng chứng và người chịu trách nhiệm cho từng điều kiện.
