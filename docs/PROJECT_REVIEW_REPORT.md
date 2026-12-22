# Báo cáo rà soát dự án Bot Telegram

Ngày 22/12/2026 · Kiểm tra trên bản làm việc tại C:\Work\Bot_Telegram, gồm cả thay đổi chưa commit.

**Kết luận: chưa đủ điều kiện mở bán tiền thật.** Có thể tiếp tục nghiệm thu trên môi trường cách ly. Đã kiểm tra đồng thời ở PostgreSQL, qua HTTP NestJS, với Telegram và các nguồn thanh toán giả lập, cùng Chrome chạy bản build web. Ba việc còn chặn phát hành là xác minh dữ liệu và bí mật ở môi trường đích, xử lý xung đột kho cũ, và hoàn tất đối soát tiền – kho cùng các ca staging chưa có bằng chứng.

## Phạm vi và cách đọc

Đối chiếu README, tài liệu 01–06, admin-access, hướng dẫn trong apps/web, schema, SQL, script khởi động, diff và các module liên quan. Theo dấu từ menu, chọn mua, giữ kho, thu tiền, cấp hàng đến gửi lại, bảo hành và đối soát. Kiểm tra cả gói shared, phân quyền, dashboard, session, truy vấn danh sách, worker, cache và giao diện. Đây là rà soát theo luồng và rủi ro. Chưa đọc từng dòng hay bấm từng điều khiển trong mọi tổ hợp quyền, thiết bị và dữ liệu.

- [Kiểm tra tháng 12](kiem-tra-thanh-toan-2026-12-17.md) được đối chiếu với kiểm thử MoMo, SePay, ngân hàng và lịch sử. [Tệp rà soát ngày 21](ra-soat-thanh-toan-giao-hang-2026-12-21.md) trong workspace hiện chủ yếu tóm tắt Binance. Không suy diễn nội dung các mục vắng mặt từ số thứ tự được trích dẫn nơi khác.
- Các ID 01–20 giữ thứ tự và mức độ của [báo cáo kiểm định lại](kiem-dinh-lai-thanh-toan-hoan-tien-va-van-hanh-2026-12-21.md). ID 01–02 đã có biện pháp bảo vệ từ [đợt nghiệm thu hai P0](nghiem-thu-hai-p0-2026-12-22.md), được chạy lại và mở rộng. ID 21–30 gồm phát hiện bổ sung và biện pháp phòng ngừa. Số đếm dưới đây là số mục được đánh giá, kể cả lỗi cũ đã sửa và rủi ro phòng vệ, không phải số lỗi mới hoặc số lỗi đang mở.
- Workspace thay đổi đồng thời, đặc biệt là theme, lọc ngày, tài khoản, người dùng, seed và script dev. Giữ các chỉnh sửa có sẵn. Không quy toàn bộ diff cho đợt này, không commit, push, deploy hay thay khóa. Chưa có bản phát hành được đóng băng theo commit.

| Mức | Số mục | ID |
|---|---:|---|
| P0 | 6 | 01, 02, 21, 22, 25, 30 |
| P1 | 12 | 03–10, 23, 24, 26, 27 |
| P2 | 10 | 11–20 |
| P3 | 2 | 28, 29 |
| **Tổng** | **30** | |

## Phát hiện và bằng chứng

Đường dẫn viết gọn theo apps/api/src/modules, apps/web/src, apps/api/prisma. “Đạt” chỉ áp dụng cho kiểm thử ghi trong cùng dòng. “Qua mã” nghĩa là chưa có ca chạy riêng đủ để kết luận. Tên bộ test ở bảng dưới tương ứng với các tệp trong apps/api/src/test hoặc test của web.

| ID | Mức độ | Module | Lỗi | Nguyên nhân | Cách sửa | Kiểm thử | Trạng thái |
|---|---|---|---|---|---|---|---|
| 01 | P0 | Thanh toán | Một khoản có thể cấp tiền hai lần | Mỗi nguồn có mã khác nhau, có thể thiếu tham chiếu | Giữ khóa tài khoản, đối chiếu bí danh và giữ khoản nghi trùng trong bank-reconciliation.ts và payments.service.ts. Bổ sung chặn dữ liệu mâu thuẫn trước ghi | p0-concurrency, sepay, hai thứ tự, bốn nguồn, ví | Đạt các mẫu thử. Ca mơ hồ vẫn cần sao kê |
| 02 | P0 | NCC | Cùng hàng API vào hai đơn | Nội dung ghi chú thay đổi, xử lý mua đồng thời | supplier-credentials.ts, saveSupplierItems, guard-supplier-credentials.sql và outbox.worker.ts kiểm tra trọn lô và kiểm lại khi giao | supplier-duplicates, p0-concurrency, hai worker, một người nhận | Đạt trên cụm đã cài guard |
| 03 | P1 | Đối soát | Thiếu nút ghép thủ công, có thể dùng số tiền trên màn hình cũ | UI không gọi đủ API, dữ liệu thay đổi giữa xem và lưu | PaymentHistoryDialog.tsx, PaymentReview.tsx, payments.controller.ts và matchTarget, match, allocate. Hiện mã đơn, người nhận, số còn thiếu và lý do. Kiểm lại bot, tài khoản ngân hàng, số tiền, trạng thái trong transaction | Chrome ghép 7.500đ, API hai người ghép, dữ liệu cũ trả 409 | Đạt |
| 04 | P1 | Lịch sử | Thu sau hủy mất khỏi ứng dụng sau 15 ngày | Dọn, liệt kê và ghép cùng áp hạn lưu | payment-history.ts và payments.service.ts giữ khoản IN chưa xử lý, chứng từ và quyền tìm, ghép | Dữ liệu 17 ngày tuổi, tìm và ghép lại, kiểm tra UTC và GMT+7 | Đạt, thay đổi chính sách lưu |
| 05 | P1 | Sau hoàn | Tiền mới bị coi là báo trùng | Nhánh kết thúc đơn dùng chung trạng thái | allocate đưa tiền mới sau REFUNDED vào LATE_EXPIRED, báo shop, không cấp thêm | Hai admin ghi hoàn, phát sinh giao dịch mới | Đạt |
| 06 | P1 | QR nguồn API | Đơn ngoại lệ đã thu bị kẹt hoàn | QUEUED chưa gọi NCC được xử lý như lệnh đã gửi | orders.service.ts, statusOptions và recordStatus kiểm tra job, thời điểm gửi và mã mua. Dừng ý định chưa gửi, lưu lý do. retryPaidException kiểm lại tổng phân bổ | p0-concurrency, suppliers, sepay | Đạt nhánh đã thử, trường hợp chưa rõ kết quả phải đối chiếu |
| 07 | P1 | ACB, webhook lô | Cùng mã khác tiền có thể bị bỏ qua hoặc bản đầu được cấp tiền trước | Lọc theo mã hoặc xử lý lần lượt trước khi kiểm cả lô | conflictedIds và đồng bộ ACB so số tiền, chiều, nội dung và mã trong lô. Đối chiếu số tiền và chiều với ACB đã lưu. Báo xung đột, xử lý độc lập các dòng hợp lệ | payment-connection.spec, sepay, p0-concurrency | Đạt các trường hợp đã thử |
| 08 | P1 | Telegram | Một lần chọn tạo cả đơn QR và ví | Khóa lặp phụ thuộc phương thức | telegram.builder.ts và createOrder dùng cùng định danh lần chọn, kiểm khóa cũ, từ chối đổi phương thức trên cùng lần mua | sepay, QR rồi ví, bấm lặp | Đạt |
| 09 | P1 | Ticket | Nháp có thể sang khách khác | State form tồn tại qua thay đổi ticket, bot | TicketsPage.tsx và AdminLayout.tsx tách state theo đích. tickets.controller.ts và tickets.service.ts kiểm tra bot khi đọc | Chrome đổi ticket, đổi bot khi request cũ chưa xong | Đạt |
| 10 | P1 | Gói hosted | Hướng dẫn chuyển khoản mẫu và đổi gói không đối chiếu | Luồng demo chưa có hóa đơn | Bản làm việc đã bỏ hướng dẫn mẫu và giới hạn đổi gói trong AccountSubscriptionPage.tsx, account.service.ts. Chế độ internal ẩn API hosted | bot-access và rà mã, chưa thanh toán hosted | Đã có thay đổi song song. Chưa nghiệm thu thu phí |
| 11 | P2 | Telegram | Trả lời nhầm ticket mới nhất | Chọn theo lần cập nhật gần nhất | telegram.builder.ts kiểm tra người gửi của tin được trả lời, mã ticket, chủ và bot. Không tự đoán nếu có nhiều ticket | Hai ticket, tin mơ hồ và trả lời đích danh | Đạt cho mẫu tin hiện tại |
| 12 | P2 | Hỗ trợ | Khách chặn bot nhưng ticket vẫn chờ khách | Outbox ghi DONE khi gửi thất bại | outbox.worker.ts, failTicketReply ghi FAILED và thông báo hệ thống, đưa về NEED_REPLY nếu không có phản hồi mới hơn, thoát HTML | sepay, 403, bỏ chặn và gửi lại | Đạt |
| 13 | P2 | Đơn thử | Đơn test chiếm hạn mức và lọt vào hỗ trợ | Thiếu customerOrders ở một số truy vấn | orders.service.ts, support.controller.ts, tickets.service.ts và Telegram dùng cùng điều kiện. Hàng thử vẫn giữ kho vật lý | inventory và support.spec, rà truy vấn | Đạt một phần, chưa lặp đủ tổ hợp hạn mức |
| 14 | P2 | BANK | Nhập giờ lệch theo múi giờ máy | Input datetime-local thiếu chỉ định vùng | PaymentHistoryDialog.tsx trong bản làm việc đã ghi GMT+7 và quy đổi rõ | Rà mã, test mốc ngày phía API | Có sẵn, chưa thử cùng form ở hai múi giờ |
| 15 | P2 | Shop web | Khó mua tiếp khi PAID hoặc EXCEPTION kéo dài | Đơn đang theo dõi khóa danh mục | ShopPage.tsx cho xác nhận mở lần mua riêng khi không cần điền form giao hàng | Build và rà mã | Chưa thử đủ trên trình duyệt khách |
| 16 | P2 | Admin đơn | Thông tin chờ trả tiền không tự cập nhật | Không tải lại khi chỉ có đơn chờ | OrdersPage.tsx tải lại danh sách và chi tiết chờ. API đối chiếu số tiền trước hoàn một phần | sepay, p0-concurrency và build | Đạt phía API, chưa quan sát đủ chu kỳ UI |
| 17 | P2 | Ticket | Không tìm được dòng thứ 31 | Chỉ gọi trang đầu | TicketsPage.tsx và tickets.service.ts phân trang theo bộ lọc, sắp ổn định, cập nhật cache | Chrome với 31 ticket | Đạt, chưa thử 61 dòng đang cập nhật |
| 18 | P2 | Nhãn đơn | Nhãn ẩn đơn hết hạn, ngoại lệ, khó khôi phục | Lọc theo nhãn và giới hạn DTO | admin-status.ts lọc EXCEPTION, EXPIRED theo hệ thống. orders.controller.ts và setAdminStatus chỉ cho trả về đúng trạng thái gốc. OrdersPage.tsx thêm lựa chọn | p0-concurrency, khôi phục và chặn đổi sai | Đạt |
| 19 | P2 | Quyền đơn | SUPPORT thấy nút hủy hoặc gửi lại | UI chỉ kiểm tra trạng thái | list và getById trong orders.service.ts trả quyền theo bot. OrdersPage.tsx kiểm tra trước khi hiển thị, giữ kiểm soát API | bot-access, OWNER, ACCOUNTANT, SUPPORT và người khác bot | Đạt API, chưa chụp từng vai trò |
| 20 | P2 | Tìm nhanh | Chuyển trang làm mất từ khóa | Điều hướng chỉ chọn đường dẫn | AdminLayout.tsx truyền search và các trang đơn, sản phẩm nhận từ URL | Build và rà mã | Chưa thử mọi tiền tố |
| 21 | P0 | Kho nội bộ | Hai kho riêng nhập cùng thông tin khi bỏ kiểm trùng | Kiểm tra tùy chọn chỉ theo sản phẩm và ngoại lệ nguồn API | accounts.service.ts, supplier-credentials.ts, SQL guard và normalize-supplier-credentials.ts dùng chung hash dòng đầu, khóa có thứ tự, kiểm tra nhập, sửa, cấp và mở lại hàng | supplier-duplicates, inventory, lô, sửa, hai chiều local/API, lịch sử | Đạt sau cài guard. Phải xử lý dữ liệu cũ trước mở bán |
| 22 | P0 | Ghép tiền | Dùng được khoản đang hoàn hoặc đã hoàn qua phiếu | match chỉ trừ phân bổ và kiểm ví, không kiểm Refund | payments.service.ts, lockReceipt chặn phiếu chưa bị từ chối dưới khóa giao dịch. list trả cờ, PaymentHistoryDialog.tsx ẩn nút | Trước sửa nhận MATCHED. Sau sửa REQUESTED, APPROVED, COMPLETED trả 409, REJECTED cho ghép | Đạt cho phiếu gắn transactionId |
| 23 | P1 | Hết hạn | Tiền thiếu ghi nhận nhưng đơn có thể vẫn giữ kho tới lượt quét sau | Cron dùng SKIP LOCKED, webhook giữ khóa rồi chỉ trả LATE_EXPIRED | orders.service.ts dùng chung expireLockedReservation cho cron và allocate đang giữ khóa. Xóa QR và trả đúng hàng RESERVED | Đã gặp PENDING_PAYMENT thay vì EXPIRED. Thêm ca không chạy cron, kiểm kho, một thông báo và không giao | Đạt |
| 24 | P1 | Bảo hành | Cấp tiếp hàng vừa đổi bằng yêu cầu cũ | Chỉ kiểm trạng thái và hạn | tickets.service.ts, swapWarrantyAccount kiểm job và tin khách phát sinh sau lần đổi. Lỗi gửi thì gửi lại đúng hàng | inventory, tranh đổi, hết hạn, gửi lại và yêu cầu mới | Đạt nhánh đã thử |
| 25 | P0 | Phiên admin | Có thể hiển thị cache phiên khác | Snapshot không gắn phiên và response cũ đến sau đổi phiên | App.tsx, lib/api.ts, lib/queryCache.ts ràng buộc sid, xóa state theo sự kiện storage, loại phản hồi token cũ | Rà mã, build, kiểm đổi bot riêng | Đã gia cố. Chưa mô phỏng hai tài khoản đổi phiên ở hai tab |
| 26 | P1 | Nhiều bot | Đang xem kho chi tiết vẫn có thể thao tác nhầm bot | Đổi bot giữ ID tài nguyên cũ | AdminLayout.tsx rời trang chi tiết, ProductAccountsPage.tsx kiểm tra bot của sản phẩm, tách form | Chrome đổi bot và kiểm quyền API, rà mã kho | Đạt một phần, chưa lưu form kho đang sửa khi đổi bot |
| 27 | P1 | Log, Telegram | Lỗi mạng thô có thể mang thông tin nhạy cảm | Chép thông báo ngoại lệ vào log hoặc kết quả job | telegram-manager.service.ts, outbox.worker.ts thay bằng mô tả phân loại và mã lỗi ở đường đã rà | 403, retry, rà cách ghi lỗi | Đã gia cố, chưa kiểm mọi nơi thu log |
| 28 | P3 | Bộ nhớ bot | State chờ nhập có thể tăng mãi | Map theo khách không có giới hạn | telegram.builder.ts, ChatState giới hạn 20.000 mục mỗi bộ, hết hạn 30 phút cho nhập liệu và 24 giờ cho ID giao diện | command-menu, sepay, rà mã | Chưa kiểm tải dài hạn |
| 29 | P3 | Kho | K03 có lượt nhập 10.100 dòng vượt 8 giây | Cập nhật cùng sản phẩm sau từng dòng nhập hoặc xóa | triggers.sql, apply-triggers.ts gộp INSERT và DELETE theo sản phẩm và thứ tự ID. UPDATE vẫn theo dòng, cài SQL trong một transaction | K03, 5 bộ đếm, 2 sản phẩm, UPDATE, rollback và cài lại | Đạt trên DB thử |
| 30 | P0 | Môi trường E2E | Có thể chạy vào cụm có dữ liệu dùng thật | Script gốc có thể gọi ensure và nạp URL mặc định | package.json, vitest.e2e.config.ts, verify-test-database.ts yêu cầu URL thử riêng, kiểm tra đích từ chính máy chủ, chạy tuần tự theo tệp | 7 unit kiểm URL, global setup xác minh cụm thật khi chạy bộ E2E | Đã chặn đường chạy chuẩn. Sự cố lịch sử còn mở |

## Ma trận 20 tình huống

Các tên rút gọn sau trỏ đến [inventory](../apps/api/src/test/inventory-e2e.spec.ts), [p0](../apps/api/src/test/p0-concurrency-e2e.spec.ts), [sepay](../apps/api/src/test/sepay-e2e.spec.ts), [suppliers](../apps/api/src/test/suppliers-e2e.spec.ts), [duplicates](../apps/api/src/test/supplier-duplicates-e2e.spec.ts), [history](../apps/api/src/test/payment-history-e2e.spec.ts) và [admin-switch](../apps/web/test/admin-switch.cjs). Một số ca tái sử dụng kiểm thử đã có. Các ca cạnh tranh chạy trên PostgreSQL, các hệ thống bên ngoài dùng fixture.

| # | Tình huống và kết quả quan sát | Bằng chứng |
|---:|---|---|
| 1 | 100 khách khác nhau tranh 1 dòng, chỉ 1 người giữ được, 99 bị từ chối | inventory |
| 2 | Gửi đồng thời 20 bản sao webhook, chỉ có 1 giao dịch và 1 phân bổ | p0 |
| 3 | BANK, SePay, ThueApiBank, Pay2S cùng báo, không cấp tiền lần hai trong mẫu thử | p0, sepay |
| 4 | Đơn 15.000đ chỉ có 7.500đ được nhiều nguồn báo, phân bổ 7.500đ, không tạo job giao | p0 |
| 5 | Hai khoản độc lập cùng số tiền và nội dung có bằng chứng riêng được ghi nhận đủ | p0 |
| 6 | Hết hạn đồng thời tiền thiếu, không mất tiền, trả kho. Có thêm nhánh đủ tiền sau hạn còn và hết kho | p0, sepay |
| 7 | Tiền sau hủy không tự giao, vẫn tra và ghép được sau 17 ngày | p0, sepay |
| 8 | Xác nhận tay cùng webhook trên đơn QR bị từ chối 400, không phân bổ kép | p0 |
| 9 | Lỗi Telegram sau cấp hàng, gửi lại hàng đã cấp, không trừ kho hay mua lại | sepay, suppliers |
| 10 | Mô phỏng worker mất giữa lần xử lý bằng job dở và lease hết hạn, khôi phục cùng giao dịch | suppliers, product-notice-queue. Chưa ngắt nguồn tiến trình thật |
| 11 | Hai worker nhận việc cạnh tranh, chỉ một bên có quyền xử lý theo trạng thái hoặc lease | suppliers, p0, product-notice-queue |
| 12 | Timeout sau khi có thể đã ghi nợ, tra cứu nếu có bằng chứng, chuyển REVIEW khi mơ hồ | suppliers, gồm Clonzen, Nastele và RoboticVN |
| 13 | Hai đơn nhận cùng thông tin đăng nhập, chỉ một lô được phép gửi | p0, duplicates |
| 14 | Ghi nhận hoàn lặp chỉ thành công một lần, hàng đã cấp bị cách ly | p0, inventory |
| 15 | Hai admin ghi hoàn hoặc gán cùng khoản, chỉ một thay đổi hợp lệ | p0 |
| 16 | Tranh đổi cùng tài khoản, chặn cấp tiếp khi chưa có phản hồi mới. Gửi lại không cấp dòng khác | inventory |
| 17 | Chuyển Alpha sang Beta trước khi Alpha trả về. Không hiện ticket cũ, đổi ticket xóa nháp | admin-switch và Chrome |
| 18 | Mốc 16:59:59.999 và 17:00:00 UTC thuộc hai ngày Việt Nam. Điểm bị loại khỏi doanh thu tiền | p0, DashboardService.getSummary |
| 19 | Khoản mới sau hoàn vào đối soát, không giao lại. Phiếu hoàn chưa bị từ chối cũng khóa ghép | p0 |
| 20 | Dọn sao kê vẫn giữ khoản chưa xử lý, bằng chứng, liên kết đơn, hoàn và ví | history, p0 |

## Mức bao phủ [30 ca nghiệm thu](04-nghiem-thu.md)

| Ca | Bằng chứng hiện có và thiếu sót |
|---|---|
| T01–T05 | Unit menu, danh mục, lọc hàng, đặt mua, tồn vô hạn, đặt trước và kiểm quyền qua API. Chưa đối chiếu tất cả bố cục, kéo thả, nút chat cũ, số người mới và ba lần mua trên Telegram thực. |
| T06–T09 | Nhập nhiều dòng, kiểm trùng, tranh kho, bảo hành, bộ đếm và hàng đợi thông báo có kiểm thử. Chưa thử toàn bộ thao tác sửa, xóa theo trạng thái từ UI. |
| T10–T16 | Có kiểm chữ ký, quyền sở hữu, QR, đơn giữ, lặp, thiếu, dư, muộn, hết kho và ghép tay. Chưa kiểm đủ thay đổi giá, tắt bán giữa giao dịch và cảnh báo trên mọi cổng. |
| T17 | Có mock lịch sử ACB, retry và đối chiếu nhiều nguồn. Chưa chứng minh đồng bộ bù 10 phút cho mọi cổng. |
| T18–T21 | Có ghi nhận hoàn, cách ly, giới hạn phần đã phân bổ, Dashboard GMT+7 và kiểm quyền xuất CSV. Chưa có bằng chứng chốt kỳ bất biến, điều chỉnh D2 hay đối chiếu từng dòng CSV với toàn bộ D1. |
| T22–T27 | Có ticket, 403, phân quyền chéo bot, xuất dữ liệu, mã hóa, retry thông báo và đổi bảo hành. Chưa xác minh mọi bộ lọc thẻ, IP audit, công thức CSV, ưu tiên dưới tải 429 lớn, khôi phục phiên bản mẫu tin. |
| T28 | Đã sao lưu và khôi phục PostgreSQL thử, thử đảo và áp lại chuẩn hóa hash, kiểm bộ đếm. Mất tiến trình được mô phỏng ở mức trạng thái job. Chưa thử sự cố đồng thời trên staging. |
| T29–T30 | Có kiểm giá nhóm, tồn, đặt trước, số dư, nạp ví, đơn điểm và thống kê. Chưa nghiệm thu tranh lượt coupon cuối, đảo điểm, tách doanh thu Qua Chợ và Đối tác. |

Theo [bộ số chuẩn](02-thanh-toan-doi-soat.md), D1 thu 240.000đ, doanh thu 120.000đ từ 3 đơn, AOV 40.000đ, còn treo 120.000đ. SP 3211 còn 9 và SP 3207 còn 2. D2 hoàn 80.000đ gồm 25.000đ doanh thu và 55.000đ tiền treo. Số ròng 160.000đ bằng 95.000đ doanh thu ròng cộng 65.000đ còn treo. Đây là đối chiếu số học của đặc tả. Chưa chạy được chuỗi GD01–GD08 và BH01 qua một quy trình chốt kỳ hoàn chỉnh trong ứng dụng.

## Kiểm thử trước và sau

| Bước | Kết quả và diễn giải |
|---|---|
| Mốc đầu | npm run build đạt cả ba workspace. npm test đạt 135/135. Lần E2E đầu thiếu cấu hình khi tách khỏi wrapper, 56 ca đạt nhưng 4 suite không khởi tạo được. Sau khi nạp đúng cấu hình cách ly, 92/92 đạt trong 9 tệp. |
| Tái hiện trước sửa | 56 đạt, 4 lỗi ở nhóm bổ sung gồm trùng kho local, đổi phương thức QR/điểm, mất khoản sau hủy quá hạn lưu và gắn sai trạng thái sau hoàn. Lượt tiếp theo toàn bộ 98/98 đạt. |
| Lỗi giữa các đợt | Có lượt 94/102 E2E, gồm timeout SePay, community, ảnh hưởng dây chuyền lên MoMo/kênh và K03 13,542 giây. Sau tối ưu SQL, 103/103 đạt, K03 1,811 giây. Không quy toàn bộ timeout cho máy. Một lượt sau 103/106 đạt, lộ lỗi bỏ qua khóa khi hết hạn, ghép vào tiền đã có phiếu hoàn và một ca ngân hàng trên 5 giây. Tách ca ACB và SePay thành hai kịch bản riêng, giữ các xác nhận và ngưỡng thời gian. |
| Kiểm tra cuối | npm run build thành công cho shared, API và web. npm test đạt **142/142** sau khi cập nhật mock theo điều kiện lọc và quan hệ refunds, kiểm cả việc không trả chi tiết phiếu. E2E **108/108**, 9/9 tệp, 91,38 giây. K03 thêm 9.500 dòng từ 10.100 dòng trong **1,915 giây** với giới hạn 8 giây. Không bỏ qua test hay tăng timeout để đạt. |
| Trình duyệt | Chrome headless, API NestJS cục bộ và hai bot giả. 24 đường dẫn × 3 độ rộng 1440, 820, 390 px, không ghi nhận tràn ngang hay lỗi ứng dụng/API trong lượt quét. Có kiểm đăng nhập, nháp, trang thứ hai, ghép khoản BANK 7.500đ vào đơn 15.000đ, thông báo chuyển thiếu và chuyển bot khi request cũ về muộn. Test offline admin-switch đạt 1/1 với bản build web. Hành trình ghép thật trên DB thử được chạy trước khi bổ sung cờ phiếu hoàn, cờ mới có test API riêng. |
| Chất lượng | git diff --check sạch. Còn cảnh báo Vite về chunk admin khoảng 868 kB sau minify, cảnh báo Node punycode và chuyển dòng LF/CRLF trên Windows. Lúc đồng bộ schema có bước generate Prisma gặp DLL đang dùng, client sẵn có chạy được build và E2E. Cần generate sạch trong quy trình đóng gói. |

Các bộ regression chính đã bổ sung hoặc sửa ở inventory, p0-concurrency, sepay, supplier-duplicates, bot-access, payment-history, verify-test-database.spec.ts, payment-connection.spec.ts, command-menu.spec.ts, support.spec.ts và apps/web/test/admin-switch.cjs. Kiểm thử trình duyệt độc lập cần bản build web, playwright-core và CHROME_PATH. Playwright được cài riêng trong thư mục thử, không thêm dependency cho ứng dụng. Script quét diện rộng và dữ liệu QA là công cụ cục bộ của lần rà soát này.

### Cách ly và khả năng lặp lại

- PostgreSQL 17 do phiên này tạo riêng tại %TEMP%\bot-review-81274\db, 127.0.0.1 cổng 58174, DB bot_review_81274. Bản phục hồi dùng bot_restore_review_81274 trong cùng cụm thử. Xác minh host, port, current_database() và data_directory trước thao tác. Không dùng .pgdata hay 5433. Không in thông tin đăng nhập, không thay APP_ENCRYPTION_KEY hoặc APP_HASH_PEPPER. Không gửi Telegram, mua hàng hay chuyển tiền thật.
- Đã đọc scripts/pg-local.mjs và scripts/with-env.mjs. Không dùng db:setup hay wrapper root để khởi tạo DB thử. Đã chạy build riêng và Vitest từ apps/api bằng `vitest run --config vitest.e2e.config.ts --no-file-parallelism` với TEST_DATABASE_URL riêng, kiểm đích lại trong globalSetup. Dùng dịch vụ giả và giới hạn kết nối ra ngoài trong môi trường QA. Lệnh npm run test:e2e đã bỏ bước tự ensure cụm cũ.
- Khi chạy lại, cấp một cụm riêng có thể hủy, dùng tên DB chứa thành phần test, e2e hoặc review phân cách bằng dấu gạch dưới, cổng riêng khác 5432 và 5433, đặt URL qua môi trường bảo mật. Role thử cần đọc được data_directory. Không trỏ vào bản sao có thông tin người dùng hoặc kết nối ra dịch vụ thật. Kiểm đích độc lập trước tạo schema, seed và cài trigger. Guard Vitest không bảo vệ lệnh DB gọi ngoài Vitest. Cron và worker trong một số bài quét toàn cục.
- pg_dump và pg_restore vào DB thứ hai thành công. Đã thêm một dòng thử nhiều dòng có hash cũ tại bản phục hồi. Dry-run báo 1 thay đổi, apply đổi 1, dry-run kế tiếp 0, restore đổi 1, apply lại đổi 1, không có nhóm trùng. Đã thử rollback-stock-batches.sql và cài lại trigger. Kiểm 5 trigger hoạt động và 0 sản phẩm lệch bộ đếm ở bản phục hồi. Chưa suy rộng cho kích thước hoặc xung đột dữ liệu thực.

## Nâng cấp và quay lui

Đợt này không thêm cột hay đổi enum. Có thay đổi SQL trigger và quy tắc so trùng. Trong cây hiện tại có các script SQL riêng, không coi db push là quy trình nâng cấp môi trường đang vận hành.

1. Xác minh đúng đích và phiên bản, khóa thao tác ghi, dừng worker, cron, webhook và nhập kho. Sao lưu DB, DDL cũ, phiên bản ứng dụng và cấu hình bảo mật theo quyền hạn. Khôi phục thử ở nơi riêng. Đối chiếu số dư, phân bổ, đơn chưa xong, hàng chờ gửi và cả 5 bộ đếm trước khi thay đổi.
2. Kiểm tra bảng order_delivery_contents. Nếu môi trường chưa có, xem và áp [SQL có sẵn](../apps/api/prisma/add-order-delivery-contents.sql) trước khi chạy ứng dụng có đọc snapshot. Khi hạ phiên bản nên giữ bảng để không mất dữ liệu giao đã lưu.
3. Với DATABASE_URL đã xác minh cùng hai bí mật gốc, chạy từ apps/api `tsx prisma/normalize-supplier-credentials.ts --dry-run`. Dừng khi gặp lỗi giải mã, hash không nhận dạng hoặc nhóm trùng. Đối chiếu từng nhóm với lịch sử đã giao, tách hàng đang tranh chấp khỏi luồng cấp, không tự xóa dòng đã bán. Dry-run đọc cả tài khoản cũ của sản phẩm đổi chế độ.
4. Chỉ trong cửa sổ dừng ghi, nếu cần đổi hash và đang có guard cũ thì lưu DDL trước khi dùng rollback-supplier-credentials.sql để tháo guard. Chạy `tsx prisma/normalize-supplier-credentials.ts --apply` rồi dry-run lại. Cài đồng thời [guard](../apps/api/prisma/guard-supplier-credentials.sql) và [bộ đếm](../apps/api/prisma/triggers.sql) bằng `npm --workspace @bot/api run db:triggers` từ root với URL đã xác minh. Cảnh báo nhóm trùng trong SQL không tự chặn triển khai. Không mở worker khi còn xung đột.
5. Kiểm tra 2 trigger bảo vệ và 3 trigger bộ đếm, index, số dòng theo trạng thái, hàng đã cấp, các order đang giữ và đơn chờ NCC. Cài đồng bộ API, worker và web. Chạy thử nhập, giữ, hủy, cấp, gửi lại và đối soát trên staging trước mở ghi.
6. Nếu phải lùi bộ đếm, [rollback-stock-batches.sql](../apps/api/prisma/rollback-stock-batches.sql) khôi phục trigger theo dòng. Nếu lùi guard, giữ dừng ghi, tháo guard mới, khôi phục DDL đúng phiên bản trước cùng index. Chỉ dùng `--restore` nếu phiên bản đích dùng hash nguyên nội dung vì lệnh này tính lại theo quy tắc cũ, không phục dựng chính xác một tập hash hỗn hợp. Với dữ liệu hỗn hợp, khôi phục từ bản sao đã kiểm tra trong môi trường riêng và đối chiếu trước khi chuyển lại. Không ghi đè giao dịch phát sinh. Không chạy riêng script gỡ guard rồi mở bán.

## Quyết định nghiệp vụ, rủi ro còn lại và điều kiện vận hành

- **Hàng bán riêng** kiểm trùng bắt buộc trên các kho, kể cả khi tắt tùy chọn lọc hoặc gói không hỗ trợ tùy chọn. Định danh hiện là toàn bộ dòng đầu đã trim, không suy đoán hai mật khẩu khác nhau có cùng chủ tài khoản. Nội dung chia sẻ INFINITE vẫn được phép dùng chung. Hàng riêng đã cấp vẫn được bảo vệ khi đổi chế độ. Kiểm tra trước các nhà cung cấp dùng dòng đầu làm tiêu đề chung. Không tự sửa dữ liệu trùng lịch sử.
- **Tiền chưa giải quyết** giữ cả chứng từ IN ở UNMATCHED, LATE_EXPIRED, OVERPAID, DUPLICATE ngoài 15 ngày. Cần theo dõi dung lượng và giới hạn quyền đọc, có quy trình đóng từng khoản. Không phục hồi được giao dịch đã bị xóa trước đó bằng thay đổi này. Không đảm bảo nhận mọi webhook mới có ngày giao dịch quá cửa sổ tiếp nhận.
- **Hoàn tiền** trên đơn là ghi nhận sau khi đã chi, theo tài liệu 02. Không tự chuyển khoản hoặc tự cộng lại ví, tránh hoàn hai lần. Tiền dư, thanh toán ngoài hệ thống và phiếu không liên kết transactionId cần đối chiếu bằng chứng riêng. Chưa có luồng duyệt, tự chi hoàn, đảo điểm và khóa kỳ đầy đủ. Cần một người phụ trách chi mỗi yêu cầu và kiểm chứng từ trước khi thử lại.
- **Telegram và NCC** có thể đã nhận yêu cầu trước khi mất phản hồi. Trạng thái không rõ cần kiểm tra lệnh gốc, tránh mua lại. Gửi lại Telegram có thể lặp tin nếu thất lạc xác nhận sau khi nền tảng nhận tin. Đổi tiếp hàng bảo hành cần tin khách mới sau lần cấp trước. Chưa có thử nghiệm ngắt mạng dài, khởi động lại thật giữa hai thao tác hoặc tải kéo dài.
- **Cấu hình thật** chưa được xác minh bằng giao dịch thật hay tài liệu trực tuyến mới nhất của từng nhà cung cấp. Đã thử theo hợp đồng, chữ ký và payload có trong dự án. Cần xác nhận tài khoản thực sự thuộc token ACB, quyền webhook, sai số làm tròn và tỷ giá USDT, hạn hàng và chứng từ độc lập ở sandbox của từng nhà cung cấp. Không suy diễn từ mock rằng mọi biến thể sao kê đều được khử trùng đúng.
- **Sự cố được ghi ở phiên trước** liên quan cụm mặc định và thông tin cấu hình đã xuất hiện trong đầu ra công cụ. Phiên này không truy cập cụm đó. Trước phát hành cần đối chiếu backup, nhật ký, đơn, giữ kho, ví và outbox của khoảng bị ảnh hưởng, giới hạn quyền xem bản ghi và xử lý bí mật theo quy trình có kế hoạch mã hóa lại và phục hồi. Không đổi trực tiếp khóa hoặc pepper trên dữ liệu đang dùng.
- **Trước mở bán** cần đóng các vấn đề môi trường trên, xác minh kho đích không còn xung đột, hoàn thành T01–T28 và K04–K05 trên staging, đặc biệt T17–T21, T25–T28. Chỉ mở tính năng mở rộng sau khi T29–T30 tương ứng đạt. Lấy kết quả đối soát số tiền, số dòng đã xuất và các khoản treo làm điều kiện quyết định.
