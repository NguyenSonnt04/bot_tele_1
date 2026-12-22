# Kiểm định lại thanh toán, giao hàng, hoàn tiền và vận hành

**21/12/2026 · Bot_Telegram · Nhánh `main` · HEAD `16207dd` cùng các thay đổi chưa commit**

**Khuyến nghị tạm dừng phát hành các luồng bị ảnh hưởng.** Trong môi trường thử, hệ thống đã giao đơn 15.000đ khi chỉ có một khoản chuyển 7.500đ được hai nguồn báo về. Hai khách khác nhau cũng nhận cùng thông tin đăng nhập khi nguồn bán tài khoản riêng trả trùng. Đây là kết quả mô phỏng, chưa có bằng chứng thiệt hại thực tế.

| Mức | Số mục | Tiêu chí |
|---|---:|---|
| P0 | 2 | Có thể giao sai hàng hoặc giao khi chưa thu đủ. Chặn phát hành luồng liên quan. |
| P1 | 8 | Có thể gây sai lệch tiền, kẹt hoàn, tạo đơn ngoài ý muốn hoặc gửi thông tin nhầm khách. Ưu tiên trước mở rộng vận hành. |
| P2 | 10 | Sai trạng thái, thao tác nhầm, gián đoạn hỗ trợ hoặc mua tiếp. |

Đây là **20 mục ưu tiên trong lần kiểm định này**, có cả lỗi đã nêu trong [báo cáo trước](ra-soat-thanh-toan-giao-hang-2026-12-21.md). Không cộng hai tổng. Mỗi mục ghi rõ bằng chứng. Mười ca bổ sung kiểm tra các tình huống ở 01, 02, 04–08 và 11–13. Trong đó 04 và 05 dùng chung cơ chế dọn sao kê nhưng khác thời điểm phát sinh và cách xử lý nghiệp vụ.

## Việc nên làm ngay nếu shop đang hoạt động

1. **Kế toán** dùng một nguồn ghi nhận chính cho mỗi khoản thu. Khi nhập tay trên tài khoản có đồng bộ, kiểm tra cả lịch sử nguồn tự động và sao kê gốc. Đối chiếu lại đơn đã giao có các khoản cùng số tiền, cùng mã đơn, gần giờ nhau nhưng khác nguồn. Không coi hai dòng phần mềm là bằng chứng có hai lần chuyển.
2. **Vận hành** tạm kiểm soát thủ công việc giao tài khoản dùng riêng từ nguồn chưa bảo đảm tính duy nhất. Rà soát trùng bằng mã băm, tránh đưa nội dung đăng nhập vào báo cáo.
3. **Kế toán và hỗ trợ** lập danh sách khoản tiền chưa khớp, đến sau hủy, đến sau hoàn và tiền dư hằng ngày. Lưu mã giao dịch, số tiền, mã đơn, người phụ trách và chứng từ trước khi hết cửa sổ 15 ngày. Không nhập lại giao dịch để thay thế thao tác ghép.
4. **Admin** đối chiếu chuyển tiền thực tế trước khi ghi nhận hoàn. Chỉ một người phụ trách chi cho từng yêu cầu. Kiểm tra đích nhận và bản nháp khi chuyển ticket. Nếu chạy chế độ hosted, tạm ngừng hướng dẫn thanh toán trên màn nâng gói mẫu.

## P0 · Hai lỗi chặn phát hành

### 01 · Một lần chuyển được tính hai lần khi BANK và SePay cùng báo

**Đã tái hiện trên PostgreSQL.** Đơn 15.000đ, một khoản thực nhận mô phỏng 7.500đ. Sau khi ghi sao kê BANK, đơn còn chờ. SePay báo cùng khoản, thiếu mã tham chiếu có thể sử dụng. Hệ thống lưu hai phân bổ 7.500đ, chuyển sang `PAID`, sau đó `DELIVERED` qua Telegram giả lập.

Khi tập mã tham chiếu rỗng, truy vấn tìm giao dịch liên quan không chạy. Mã riêng của hai nguồn không trùng. Xem [chuẩn hóa mã](../apps/api/src/modules/payments/bank-reference.ts#L25), [tra cứu](../apps/api/src/modules/payments/bank-reconciliation.ts#L37), [ghi nhận](../apps/api/src/modules/payments/payments.service.ts#L657) và [phân bổ](../apps/api/src/modules/payments/payments.service.ts#L885).

**Sửa và nghiệm thu.** Tạm giữ khoản khác nguồn có dấu hiệu trùng nhưng thiếu căn cứ xác nhận. Cho kế toán phân biệt hai lần chuyển thật bằng chứng từ. Thử cả hai thứ tự, nhận đồng thời và hai lần chuyển hợp lệ cùng giá trị. Với một khoản 7.500đ, tổng phân bổ phải là 7.500đ và không có lệnh giao.

### 02 · Hai đơn được cấp cùng tài khoản riêng từ nhà cung cấp

**Đã tái hiện với nguồn giả lập.** Hai khách, cùng sản phẩm, hai đơn nguồn riêng, cùng nội dung đăng nhập. Cả hai đơn đều `DELIVERED`, có hai lần gửi và hai dòng hàng nhưng chỉ một mã băm khác nhau. Chưa xác định nhà cung cấp thật có từng trả trùng hay không.

[Khâu lưu hàng](../apps/api/src/modules/suppliers/supplier-fulfillment.ts#L109) chỉ đếm hàng của đơn hiện tại. [Chỉ mục kho](../apps/api/prisma/schema.prisma#L344) không ngăn cùng nội dung xuất hiện ở đơn khác.

**Sửa và nghiệm thu.** Kiểm tra tính duy nhất khi ghi hàng dùng riêng, kể cả lúc hai đơn chạy đồng thời. Nếu trùng, đưa đơn sau vào `REVIEW`, giữ mã nguồn và chi phí, báo admin, không mua lại tự động. Hai khách chỉ được nhận hai tài khoản riêng biệt. Loại trừ sản phẩm chủ ý bán chung nội dung.

## P1 · Thu tiền, hoàn tiền và thao tác nhạy cảm

### 03 · Web admin mất thao tác ghép tiền thủ công

**Đã đối chiếu mã với Git.** Bản tại HEAD có nút “Ghép thủ công”. [Giao diện hiện tại](../apps/web/src/pages/PaymentHistoryDialog.tsx#L47) chỉ xem chi tiết và [ghi BANK](../apps/web/src/pages/PaymentHistoryDialog.tsx#L189). Không còn lệnh gọi [API ghép](../apps/api/src/modules/payments/payments.controller.ts#L255) trong web. Giao dịch thiếu mã hoặc đến sau hủy có thể bị treo dù thông báo yêu cầu kế toán vào mục Thanh toán.

**Sửa và nghiệm thu.** Khôi phục thao tác cho tiền vào còn dư, loại khoản đã nạp ví. Hiển thị số dư chưa gán, đơn đích, người nhận và lý do. Thử hai nhân viên cùng xử lý, tổng gán không vượt số thực nhận.

### 04 · Khoản thu sau hủy biến mất khỏi ứng dụng khi quá hạn lưu

**Đã tái hiện.** Đơn hủy rồi nhận 15.000đ, trạng thái giao dịch là `LATE_EXPIRED`. Giả lập giao dịch đã 17 ngày bằng cách đổi ngày trên dữ liệu thử, chạy tác vụ dọn lịch sử, còn **0 bản ghi** cho khoản đó. Không ảnh hưởng sao kê gốc ngân hàng. [Danh sách](../apps/api/src/modules/payments/payments.service.ts#L225) và [ghép thủ công](../apps/api/src/modules/payments/payments.service.ts#L791) cũng chỉ xét hôm nay và 14 ngày trước theo giờ Việt Nam.

Đây là rủi ro của [quy tắc lưu hiện tại](../apps/api/src/modules/payments/payment-history.ts#L23). Tác vụ giữ giao dịch đã có phân bổ, liên kết ví hoặc phiếu hoàn. Khoản sau hủy có thể chưa có cả ba. [Ca chuẩn](../apps/api/src/test/payment-history-e2e.spec.ts#L29) dùng khoản trễ **đã liên kết**.

**Sửa và nghiệm thu.** Tách danh sách cần xử lý khỏi cửa sổ sao kê. Giữ bằng chứng tối thiểu đến khi đối soát xong và cảnh báo trước hạn. Kiểm tra ngày 15, 16 và 17, có và không có phân bổ, cả trường hợp xử lý đúng lúc tác vụ dọn chạy.

### 05 · Tiền mới đến sau hoàn bị gắn nhãn “Thu trùng”

**Đã tái hiện.** Đơn 15.000đ nhận 5.000đ rồi admin ghi nhận hoàn phần đó. Sau đó phát sinh 10.000đ với mã giao dịch và tham chiếu khác. Đơn vẫn hoàn, hệ thống tạo một thông báo kiểm tra khi đã cấu hình người nhận, nhưng giao dịch mới mang nhãn `DUPLICATE`. Sau khi mô phỏng quá hạn lưu như mục 04, bản ghi cũng bị xóa.

[Nhánh xử lý đơn đã đóng](../apps/api/src/modules/payments/payments.service.ts#L869) trả cùng trạng thái cho khoản đến sau hoàn và giao dịch trùng. [Giao diện](../apps/web/src/pages/PaymentHistoryDialog.tsx#L21) dịch thành “Thu trùng”. [Thông báo](../apps/api/src/modules/payments/payments.service.ts#L779) chưa phân biệt nguyên nhân.

**Sửa và nghiệm thu.** Tách tiền mới sau hoàn khỏi bản báo lặp, hiển thị số tiền chưa xử lý và đơn gốc, không giao lại. Kiểm tra riêng bản báo lặp của khoản 5.000đ và khoản mới 10.000đ, chỉ khoản mới cần đối soát tiếp.

### 06 · Đơn VietQR nguồn API đã nhận đủ tiền nhưng không ghi nhận hoàn được

**Đã tái hiện.** Dựng đơn hết hạn, sản phẩm đã tắt, nguồn chưa nhận lệnh mua. Khi nhận 5.000đ, đơn có `paidAt`, chuyển `EXCEPTION`, mua nguồn vẫn `QUEUED`, `requestedAt` trống. API trả danh sách trạng thái rỗng và HTTP 409 khi ghi nhận hoàn. Đối chứng bằng mô phỏng dịch vụ cho phép hoàn trong tình huống tương đương với Binance.

[Điều kiện hoàn](../apps/api/src/modules/orders/orders.service.ts#L207) chỉ miễn trừ một trường hợp Binance. [Cấp lại](../apps/api/src/modules/orders/orders.service.ts#L1036) cần sản phẩm còn bật. Xem thêm [nhánh ghi nhận tiền](../apps/api/src/modules/payments/payments.service.ts#L926).

**Sửa và nghiệm thu.** Cho ghi nhận hoàn khi chứng minh chưa gửi lệnh mua, chưa có mã nguồn và không có tác vụ mua hoặc giao chạy. Khóa đơn, kiểm tra lại và kết thúc ý định mua cùng giao dịch. Nếu nguồn có thể đã trừ tiền, vẫn yêu cầu đối soát.

### 07 · ACB bỏ qua chênh lệch số tiền cùng mã tham chiếu

**Đã tái hiện.** Nhập BANK 7.500đ, sao kê ACB giả lập trả 15.000đ cùng mã. Hệ thống chỉ giữ 7.500đ và không tạo cảnh báo mới dù có người nhận thông báo. Chưa đủ căn cứ để kết luận nguồn nào đúng. [Bộ lọc trước khi nhập](../apps/api/src/modules/payments/payments.service.ts#L470) chỉ xét mã.

**Sửa và nghiệm thu.** So sánh chiều và số tiền trước khi bỏ qua. Giữ bằng chứng cả hai nguồn nếu lệch, không tự cộng phần chênh. Kiểm tra bản trùng chính xác, lệch số tiền và ngược chiều.

### 08 · Một lần chọn mua Telegram tạo cả đơn ví và QR

**Đã tái hiện.** Cùng một tin lựa chọn, hai thao tác gần đồng thời với ví và QR. Giá 15.000đ, ví từ 30.000đ còn 15.000đ. Có một đơn `PAID` và một đơn `PENDING_PAYMENT`. Chỉ quan sát một lần trừ ví. Nếu khách tiếp tục trả QR, có thể phát sinh lần mua thứ hai.

[Khóa tạo đơn](../apps/api/src/modules/telegram/telegram.builder.ts#L1329) chứa phương thức thanh toán. Dùng chung một định danh cho lần chọn mua, trả đơn hiện có khi bấm lại. Thử hai thứ tự, bấm lặp và mở tin mua mới có chủ đích.

### 09 · Bản nháp phản hồi có thể đi nhầm khách

**Qua mã.** [Trang ticket](../apps/web/src/pages/TicketsPage.tsx#L63) dùng một `replyText` chung. Khi chọn B lúc đang soạn cho A, [thao tác gửi](../apps/web/src/pages/TicketsPage.tsx#L91) dùng ID đang chọn và nội dung cũ. Rủi ro xuất hiện khi nhân viên bấm gửi sau khi chuyển ticket.

Tách nháp theo bot và ticket, chốt ID và nội dung cùng lúc bấm gửi. Thử A → B → A, đổi bot và chuyển khi phản hồi trước còn đang gửi. B không được hiển thị hay gửi bản nháp A.

### 10 · Màn nâng gói hosted hiển thị hướng dẫn thanh toán mẫu

**Qua mã, phụ thuộc cấu hình.** [Trang nâng gói](../apps/web/src/App.tsx#L164) dùng [số tài khoản cố định và địa chỉ demo](../apps/web/src/pages/AccountSubscriptionPage.tsx#L1213), đồng thời [hứa tự đối soát](../apps/web/src/pages/AccountSubscriptionPage.tsx#L1426). [Dịch vụ đổi gói](../apps/api/src/modules/account/account.service.ts#L622) cập nhật gói mà không có bước đối chiếu khoản thu tương ứng trong luồng này. Đây là thanh toán gói quản trị, tách với VietQR của khách.

Ẩn hướng dẫn chuyển tiền mẫu cho đến khi có hóa đơn và người nhận đã xác minh. Kiểm thử riêng ví, VietQR và USDT với giao dịch thử trước khi bật. Chưa xác minh chế độ vận hành thực tế.

## P2 · Trải nghiệm khách hàng và admin

| Mã | Bằng chứng và tác động | Cách sửa và tiêu chí kiểm tra |
|---|---|---|
| 11 | **Đã tái hiện.** Khách trả lời đích danh tin Telegram của ticket 13, nội dung vào ticket 14 mới hơn của cùng khách. [Bot chọn ticket cập nhật cuối](../apps/api/src/modules/telegram/telegram.builder.ts#L1972). | Lưu liên kết tin đã gửi với ticket. Nếu có nhiều ticket mà không xác định được đích, yêu cầu chọn. Thử hai ticket ở hai đơn khác nhau. |
| 12 | **Đã tái hiện.** Khách chặn bot, [tác vụ phản hồi](../apps/api/src/modules/telegram/outbox.worker.ts#L203) kết thúc `DONE` kèm lỗi, [ticket](../apps/api/src/modules/tickets/tickets.service.ts#L293) vẫn `WAITING_CUSTOMER`. Khách không nhận được tin Telegram. | Hiện trạng thái gửi riêng, đưa yêu cầu về hàng chờ xử lý khi không gửi được. Thử chặn bot, bỏ chặn và gửi lại đúng một lần. |
| 13 | **Đã tái hiện.** Một đơn thử và bốn đơn thật đang giữ kho khiến đơn thật thứ năm bị từ chối dù còn ba tài khoản. Tạo ticket cho đơn thử cũng thành công. [Đếm hạn mức](../apps/api/src/modules/orders/orders.service.ts#L657), [danh sách hỗ trợ](../apps/api/src/modules/tickets/support.controller.ts#L66) và [tạo ticket](../apps/api/src/modules/tickets/tickets.service.ts#L244) thiếu bộ lọc đơn thật theo [nghiệp vụ](01-nghiep-vu.md#L12). | Áp dụng [bộ lọc đã có](../apps/api/src/modules/orders/sales-filter.ts#L4) nhất quán. Đơn thử vẫn giữ kho vật lý, không chiếm hạn mức mua trực tuyến hoặc xuất hiện trong hỗ trợ khách. |
| 14 | **Qua mã.** [Form nhập BANK](../apps/web/src/pages/PaymentHistoryDialog.tsx#L268) dùng múi giờ máy, [lịch sử](../apps/web/src/pages/PaymentHistoryDialog.tsx#L23) dùng giờ Việt Nam. Máy UTC nhập 10 giờ theo sao kê Việt Nam sẽ hiển thị 17 giờ, có thể bị từ chối do ở tương lai. | Ghi rõ GMT+7 và chuyển đổi theo múi giờ đó. Nhập cùng giờ trên máy UTC và GMT+7 phải cho cùng một thời điểm. |
| 15 | **Qua mã.** [Shop web](../apps/web/src/pages/ShopPage.tsx#L148) không có nút mua mới khi `EXCEPTION` hoặc `PAID` kéo dài. [Danh mục](../apps/web/src/pages/ShopPage.tsx#L287) bị khóa khi có đơn, tab giữ phiên qua tải lại. | Cho mở lần mua mới có xác nhận, giữ đường theo dõi đơn cũ và nêu rõ khách không cần trả lại đơn đã thu. |
| 16 | **Qua mã.** [Chi tiết và danh sách đơn](../apps/web/src/pages/OrdersPage.tsx#L378) không tự làm mới khi chỉ có đơn chờ. [Ứng dụng](../apps/web/src/App.tsx#L47) tắt tải lại khi quay về tab. Admin có thể nhìn số tiền cũ sau khi khách chuyển thêm. | Làm mới đơn chờ đang xem và xác minh số tiền trước thao tác. Kiểm tra nhận thiếu rồi đủ khi hộp thoại vẫn mở. Máy chủ hiện có kiểm tra số tiền khi ghi nhận hoàn một phần. |
| 17 | **Qua mã.** [Trang hỗ trợ](../apps/web/src/pages/TicketsPage.tsx#L66) chỉ lấy danh sách mặc định, bỏ qua phân trang. [API](../apps/api/src/modules/tickets/tickets.service.ts#L36) mặc định 30 dòng. Không thể duyệt đến ticket thứ 31 trong cùng bộ lọc. | Thêm chuyển trang hoặc tải tiếp. Thử 31 và 61 ticket, kể cả khi có ticket vừa cập nhật. |
| 18 | **Qua mã.** Đổi nhãn đơn hết hạn hoặc ngoại lệ sang “Đang xử lý” làm đơn biến mất khỏi [lọc trạng thái gốc](../apps/api/src/modules/orders/admin-status.ts#L39). [Danh sách nhãn được lưu](../packages/shared/src/index.ts#L12) thiếu `EXPIRED` và `EXCEPTION` để trả lại trạng thái gốc. | Cho xóa nhãn và lọc riêng theo trạng thái hệ thống. Thử trên đơn đã nhận tiền chờ xử lý. |
| 19 | **Qua mã.** Nút [hủy đơn](../apps/web/src/pages/OrdersPage.tsx#L337) và [gửi lại](../apps/web/src/pages/OrdersPage.tsx#L773) có thể hiện với nhân viên hỗ trợ chỉ được xem đơn. [Quyền phía API](../apps/api/src/common/guards/bot-access.ts#L4) vẫn giới hạn thao tác. | Ẩn hoặc vô hiệu hóa theo quyền và trạng thái. Đối chiếu lần lượt OWNER, ACCOUNTANT và SUPPORT. |
| 20 | **Qua mã.** [Tìm kiếm nhanh](../apps/web/src/components/AdminLayout.tsx#L164) dùng tiền tố để chọn trang rồi xóa từ khóa mà không chuyển truy vấn sang trang đích. | Truyền từ khóa qua URL và đồng bộ khi URL đổi. Thử mã đơn, tên sản phẩm và tìm lại khi đang ở đúng trang. |

## Hoàn trả, bảo hành và kiểm tra vận hành

- **Hoàn tiền là ghi nhận sau khi đã chi.** [Hướng dẫn vận hành](02-thanh-toan-doi-soat.md#L9), [màn xác nhận](../apps/web/src/pages/OrdersPage.tsx#L247) và [xử lý máy chủ](../apps/api/src/modules/orders/orders.service.ts#L259) thống nhất. Nút không tự chuyển tiền hoặc cộng lại ví. Tiền dư hoặc chưa gán phải đối soát riêng. Phiếu yêu cầu, phê duyệt và tự chuyển tiền chưa nằm trong thao tác này.
- **Đổi bảo hành 1–1.** [Kiểm thử kho](../apps/api/src/test/inventory-e2e.spec.ts#L307) đã qua với đổi đồng thời, từ chối khi hết hạn, gửi lại hàng đã cấp và xử lý hoàn. Hàng đã cấp được cách ly sau hoàn, hàng chỉ đang giữ có thể trả lại kho. Khi Telegram lỗi, ưu tiên gửi lại từ ticket gốc để tránh cấp thêm.
- **Kết nối ACB.** [Kiểm tra kết nối](../apps/api/src/modules/payments/payments.service.ts#L348) xác nhận đọc được lịch sử. [Khi nhập](../apps/api/src/modules/payments/payments.service.ts#L418), hệ thống dùng thông tin tài khoản của kênh. Chưa thấy bước xác minh độc lập token thuộc đúng tài khoản. Nên đối chiếu một giao dịch mẫu trước khi bật tự động. Đây là rủi ro cấu hình cần xác minh, chưa có bằng chứng tiền vào sai tài khoản.
- **Các mục cũ chưa chạy lại riêng trong đợt này** gồm tin QR cũ sau chuyển thiếu, nạp ví SePay, ghi chú trùng cú pháp nạp, mở lại nội dung dài và trùng mã đơn ngẫu nhiên. Giữ các mục 07, 09, 10, 12, 16 của [báo cáo trước](ra-soat-thanh-toan-giao-hang-2026-12-21.md) trong danh sách kiểm tra tiếp. Không tính các mục này vào 20 mục trên.

## Bằng chứng và giới hạn

Ba agent rà soát song song thanh toán, hoàn trả và vận hành. Bản sao kiểm thử chứa mã đang làm việc, gồm cả tệp mới. Đã đối chiếu nội dung tệp nguồn API, Prisma, web và shared với workspace. Không thay đổi mã chạy của dự án.

| Kiểm tra | Kết quả |
|---|---|
| Build shared, API, web | Thành công. Vite cảnh báo gói admin khoảng 812 kB sau thu nhỏ. |
| Unit test API | 135/135 đạt trên 23 tệp. 61 ca thanh toán và 12 ca đơn hàng, hỗ trợ là tập con. |
| E2E có sẵn | 66/66 đạt trên 7 tệp với PostgreSQL 17 riêng. Lượt đầu 65/66 do cơ sở dữ liệu thử thiếu ràng buộc giới thiệu. Sau khi chạy [bước chuẩn bị của dự án](../apps/api/prisma/prepare-referrals.ts), chạy lại toàn bộ đạt, không sửa mã ứng dụng. |
| 10 ca bổ sung | 10/10 cho kết quả khác tiêu chí đề xuất. Mỗi mục tái hiện ở trên ghi dữ liệu đầu vào, kết quả và điều kiện nghiệm thu. Các ca chỉ chạy trên bản sao, chưa thêm vào bộ test chính. Với mục 04–05, điều kiện giữ khoản chưa xử lý là đề xuất thay đổi chính sách lưu. |
| Phạm vi | Dùng dữ liệu giả, ngân hàng, Telegram, Binance và nguồn hàng giả lập. Không giao dịch thật, không dùng dữ liệu bán hàng. Các kết luận về màn hình dựa trên mã và hợp đồng API, chưa thao tác trình duyệt. Phiên này không cung cấp công cụ quét Codex Security. |

**Điều kiện đề xuất để phát hành lại.** Xử lý hai P0 trước, bổ sung ca hồi quy cho mười tình huống và chạy lại bộ chuẩn. Kiểm tra các P1 áp dụng cho cấu hình triển khai. Nghiệm thu từ giao diện khách và admin trên môi trường thử, đối chiếu từng khoản thực nhận, số đã phân bổ, số đã hoàn, hàng đã cấp và tác vụ còn chờ. Kết quả này không chứng minh hệ thống hoàn toàn hết lỗi.
