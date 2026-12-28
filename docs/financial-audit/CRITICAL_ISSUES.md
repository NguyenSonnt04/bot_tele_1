# Sổ lỗi và tiêu chí đóng

Ngày 27/12/2026. Đường dẫn module bên dưới tính từ `apps/api/src/modules/`, tên bộ E2E tính từ `apps/api/src/test/`. Tên hàm, mã sự kiện và tên ca kiểm thử dùng để tìm đúng vị trí khi số dòng thay đổi. **Đã sửa** chỉ có nghĩa đã sửa mã và kiểm tra trên dữ liệu giả. **Mở** gồm cả các biện pháp giảm rủi ro chưa đủ bằng chứng để nghiệm thu.

| Mức | Đã sửa | Mở | Tổng |
|---|---:|---:|---:|
| P0 | 3 | 2 | 5 |
| P1 | 8 | 1 | 9 |
| P2 | 2 | 1 | 3 |
| Tổng | 13 | 4 | 17 |

## P0

### F01 · Một khoản thu cấp hai lần sức mua · Đã sửa

- `payments/payments.service.ts` tại recordTransfer, creditReceipt, match và `payments/bank-reconciliation.ts` tại possibleUnlinkedCredit. Sửa ví rời biên lai cho phép cộng 50.000đ rồi webhook NAP cộng thêm 50.000đ. Có thể mua hàng vượt thực thu.
- Dùng nghiệp vụ nạp theo biên lai, khóa chung, kiểm tra điều chỉnh cả hai thứ tự và giữ trường hợp nghi trùng. Lịch sử đã cấp chỉ bổ sung chứng cứ. Hồi quy financial-payments F01 gồm 100 webhook, hai admin, hoàn chạy cùng nạp và khởi tạo lại service. p0-concurrency kiểm tra bốn nguồn.
- Ngoài cửa sổ dò theo số tiền hoặc khi sai mã người nhận, cần chứng từ gốc. Điều chỉnh tùy ý bằng chứng từ giả vẫn là rủi ro nội bộ.

### I01 · Hai lệnh giao cùng đơn · Đã sửa

- `telegram/outbox.worker.ts` tại xử lý DELIVER_ORDER và `orders/fulfillment-proof.ts`. Khóa theo từng job không đủ khi có hai ID khác nhau. Dựng hai job cho một đơn PAID có thể gửi bí mật hai lần.
- Kiểm tra đơn và bằng chứng trước gửi, đánh dấu lần gửi đang diễn ra, giữ kết quả không rõ. inventory-e2e kiểm tra “two different jobs” và phục hồi sau gián đoạn. Telegram có thể đã nhận trước khi mất kết nối, vẫn phải xác minh bên ngoài.

### I02 · Bán lại hàng có dấu vết đã xuất · Đã sửa

- `orders/orders.service.ts` tại createAndReserve, createAndPayWithBalance và `partners/partner.service.ts` tại cấp hàng. Dòng AVAILABLE còn soldAt hoặc liên kết cấp cũ có thể bị cấp lần nữa, làm lộ tài khoản và trừ tiền sai.
- Chỉ chọn dòng sạch, hoàn tác nếu thiếu số lượng. inventory-e2e thử AVAILABLE với soldAt, 100 khách tranh hàng cuối và dừng tiến trình giữa giao dịch. Hàng cũ không rõ đã bị đọc vẫn cần cách ly.

### O01 · Phạm vi thay đổi trên cụm cũ chưa rõ · Mở

- [Biên bản 22/12](../nghiem-thu-hai-p0-2026-12-22.md), mục sự cố môi trường và `scripts/pg-local.mjs` tại ensure. Phiên cũ chạy ngoài phạm vi đã xác minh. Quét hết hạn hoặc worker có thể tác động đơn, giữ kho và hàng đợi. Gỡ DDL không phục hồi dữ liệu.
- Mô phỏng an toàn trên cụm dùng một lần với đơn hết hạn và job của hai bot, so trạng thái trước và sau quét. Các ca expiry và smoke restore kiểm tra được cơ chế, không chứng minh tác động lịch sử. Cần chủ dữ liệu ký đối chiếu backup, log, WAL và từng chênh lệch. Phiên này không truy cập cụm cũ.

### O02 · Thông tin truy cập từng xuất hiện trong đầu ra · Mở

- Cùng biên bản, mục thông tin kết nối và khóa ứng dụng. Người có quyền đọc bản ghi cũ có thể tiếp cận dữ liệu. Tái hiện an toàn bằng cấu hình giả và thử phục hồi với khóa hoặc pepper giả sai.
- Smoke restore kiểm tra đúng và sai khóa trên dữ liệu giả. Chưa có biên bản giới hạn truy cập, thu hồi, đổi thông tin, mã hóa lại, tính lại hash và khôi phục bằng bộ mới. Không tự đổi thông tin thật.

## P1

### F02 · Replay khi số dư quay về số cũ · Đã sửa

`users/users.service.ts` tại update và `partners/partner.service.ts` tại adjustWallet. Chỉ so số dư khiến yêu cầu 0 → 100.000đ được gửi lại sau khi chi hết. Khóa ví và đối chiếu requestId, tác nhân, nội dung, chứng từ. financial-ledger F02 và partner-api kiểm tra replay, 20 lần mua, sai actor và sai nội dung. Hai UUID khác nhau vẫn cần kiểm soát nghiệp vụ.

### F03 · Nhiều người nhận cùng TxID · Đã sửa

`payments/binance-conflicts.ts` tại checkBinanceClaim, `payments/binance-history.ts` tại claimBinanceReceipt. Hai ví hoặc đơn và ví cùng khai 2 USDT, duyệt người đến trước có thể giao nhầm. Khóa toàn hệ thống và buộc kiểm tra độc lập khi trùng ứng viên. financial-payments F03 và sepay-e2e kiểm tra tranh chấp, duyệt, dùng lại mã. Người duyệt vẫn chịu trách nhiệm xác thực chứng từ người gửi.

### F04 · Đích nhận ThueApiBank chưa được xác minh trên cấu hình thật · Mở

`payments/payments.service.ts` tại readThueTransfer, receive, recordTransfer. Token đúng nhưng trường mở rộng mâu thuẫn có thể ghi vào nhầm kênh. Dựng thông báo có accountNumber khác, cả trước và sau BANK. Đã giữ hai trường hợp, chặn thay accountNumber bằng subAccount của Pay2S, lưu dấu báo cáo cũ. financial-payments F04 đạt. Chưa có bằng chứng nhà cung cấp ràng buộc từng token thực tế với đúng BIN và tài khoản. Cần kiểm chứng trước khi bật tự động.

### F05 · Hoàn đơn hết hàng bị báo mất kho · Đã sửa

`orders/orders.service.ts` và `payments/reconciliation.service.ts` tại PAID_POOL_NOT_ISSUED và stockSnapshot. Đơn pool hết hạn nhận đủ tiền khi hết hàng bị áp điều kiện đã xuất, chặn sổ dù đã hoàn. Ghi dấu không cấp hàng, yêu cầu hoàn đủ và không có dấu vết giao. p0-concurrency và reconciliation-close F05 kiểm tra cả trường hợp hàng đã xuất biến mất. Dữ liệu cũ thiếu dấu phải điều tra.

### F06 · Duyệt sau nửa đêm làm sai ngày chi · Đã sửa

`payments/refund.service.ts` tại ghi refund_settlements và `payments/reconciliation.service.ts` tại amounts. Ngày cập nhật phiếu từng thay ngày chi, làm kẹt kỳ. Dùng thời điểm chi thực và bằng chứng đảo đơn. financial-ledger F06 kiểm tra 23 giờ 59, cả khoản đã gán đơn và chưa gán, kỳ sau bằng 0. Chứng từ mang ngày đã chốt bị chặn để xử lý riêng.

### F07 · Thu muộn làm kẹt kỳ kế tiếp · Đã sửa

`payments/late-receipt.ts` tại recordLateReceipt và `payments/reconciliation.service.ts` tại within. Sau chốt D, thêm biên lai thuộc D. Thiếu quy trình điều chỉnh nên D+1 không chốt được. Hai người xác nhận cùng biên lai, số tiền, chứng từ và kỳ mở. reconciliation-close F07 kiểm tra không tăng sao kê D+1 và không sửa D. Phạm vi là thu ngân hàng nội địa.

### I03 · Bằng chứng giao và truy xuất sau hoàn · Đã sửa

`orders/fulfillment-proof.ts`, `orders/orders.service.ts` tại recordStatusWithin, `suppliers/supplier-fulfillment.ts` và `partners/partner.service.ts`. Đơn gắn PAID thiếu phân bổ hoặc dữ liệu hàng đã cách ly có thể dẫn đến giao nhầm, mua nguồn sai hoặc trả lại bí mật cũ. Kiểm tra dữ liệu gốc tại thời điểm giao và đọc lại. order-status thử thiếu phân bổ, partner-api kiểm tra dữ liệu trả về, supplier-duplicates thử lô trùng. Đơn thủ công vẫn phụ thuộc người xác nhận.

### R01 · Ghi hoàn thiếu bằng chứng chi hoặc bút toán ví · Đã sửa

`payments/order-refund.ts` tại orderRefund, usdtRefund và `payments/refund.service.ts`. Chỉ đổi trạng thái có thể khiến admin hiểu sai đã trả. Dựng khoản hoàn POINTS hoặc USDT rồi tự duyệt, gửi lại, nhập sai số. Đã tách phương thức, đối chiếu chứng từ và ghi tăng ví đúng một lần. financial-ledger và refund-e2e kiểm tra. Cần xác minh người thụ hưởng và giao dịch ra bằng sao kê độc lập.

### W01 · Thiếu sổ ví thống nhất · Đã sửa

`payments/wallet-ledger.ts` tại postWallet, walletPeriod và `apps/api/prisma/add-wallet-ledger.sql`. Thay số dư trực tiếp 1đ có thể không bị phát hiện khi chỉ đối chiếu tiền nạp. Đã ghi bút toán trong giao dịch, chặn sửa lịch sử và chặn chốt khi sai. financial-ledger kiểm tra rollback, lệch chuỗi và đầu kỳ. Cần xác minh dữ liệu trước chuyển đổi.

## P2

### A01 · Thiếu quản lý cảnh báo theo bot · Đã sửa

`payments/financial-checks.ts`, `payments/financial-alerts.ts` và `apps/web/src/pages/FinancialAlertsPage.tsx`. Chỉ chạy SQL thủ công có thể bỏ sót sai lệch. Tạo ví lệch 1đ rồi cho hai người cùng ghi nhận. Bổ sung danh sách, lịch sử, phiên bản và giới hạn thông báo. financial-ledger và smoke kiểm tra. Cần đo chi phí truy vấn với dữ liệu lớn.

### A02 · Chưa xác định chắc chắn gián đoạn webhook im lặng · Mở

`payments/financial-checks.ts` tại SOURCE_IDLE và SOURCE_ERROR. Kênh không có tiền chuyển trong 24 giờ cho dấu hiệu giống mất kết nối. Đã cảnh báo im lặng và lỗi polling. sepay-e2e mô phỏng HTTP 502 và kiểm tra thời gian hạn chế gửi. Chưa có tín hiệu kiểm tra độc lập từ từng nguồn và lịch sử giao nhận thật. Cần đối chiếu nhật ký phát và nhận hoặc heartbeat được nhà cung cấp hỗ trợ.

### B01 · Phạm vi doanh thu và dòng tiền dễ nhầm · Đã sửa

`payments/commerce-summary.ts` tại commerceSummary và `apps/web/src/pages/DailyReconciliation.tsx`. Nạp tiền rồi mua và hoàn một đơn dễ bị cộng chồng. Tách số bán đã giao, giảm trừ thực tế, USDT, ví, đối tác, giá vốn và kho. financial-ledger kiểm tra doanh thu sau hoàn bằng 0 và T19 so từng nguồn. Dashboard cũ vẫn có phạm vi khác. Cần ký quy ước kế toán trước phát hành.
