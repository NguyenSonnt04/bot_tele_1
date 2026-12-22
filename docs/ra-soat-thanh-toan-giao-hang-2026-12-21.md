# Rà soát thanh toán, giao hàng và hoàn tiền ngày 21/12/2026

**Khuyến nghị tạm dừng phát hành bản này cho giao dịch tiền thật.** Trong môi trường thử, một khoản thu 7.500đ đã làm đơn 15.000đ được giao. Ở một ca khác, hai khách cùng nhận một tài khoản khi nhà cung cấp trả trùng dữ liệu. Chưa có bằng chứng hai tình huống này đã xảy ra với khách thật.

Đã tìm thấy **16 vấn đề**, gồm **2 P0**, **6 P1** và **8 P2**. Trong đó, 10 tình huống đã được tái hiện trên bản sao có PostgreSQL riêng, 6 phát hiện còn lại dựa vào mã. Báo cáo chỉ ghi nhận kết quả rà soát, chưa sửa ứng dụng hay triển khai.

| Ưu tiên | Hành động đề xuất |
|---|---|
| P0 | Chặn phát hành luồng liên quan cho đến khi loại được khả năng giao thiếu tiền và cấp trùng hàng. |
| P1 | Khắc phục trước khi bật tính năng liên quan cho người dùng, ưu tiên các đơn đã thu tiền và thao tác kế toán. |
| P2 | Xử lý trong đợt ổn định tiếp theo. Bổ sung thông báo, kiểm tra dữ liệu và ca kiểm thử tương ứng. |

## 1. Hai lỗi cần chặn trước khi phát hành

### 01 · P0 · Một khoản thu được tính hai lần qua BANK và SePay

**Đã tái hiện.** Trên cùng tài khoản nhận tiền có cấu hình BANK và SePay, tạo đơn 15.000đ. Nhập tay một khoản 7.500đ đúng mã đơn, rồi mô phỏng SePay báo chính khoản này với mã tham chiếu ngân hàng là `-`. Cơ sở dữ liệu có hai phân bổ 7.500đ, hàng chuyển sang `SOLD`, đơn chuyển sang `PAID` rồi `DELIVERED` sau khi trình gửi Telegram giả lập chạy. Thử nghiệm này có hai nguồn báo tiền. Không cần hai lần chuyển tiền thực tế.

**Nguyên nhân.** Khi không có mã tham chiếu dùng được, vòng tìm giao dịch liên quan không chạy. ID riêng của SePay không trùng khóa bản ghi nhập tay. Cả hai bản ghi đều được phân bổ tự động.

**Cách xử lý.** Khi khác nguồn và thiếu căn cứ phân biệt hai khoản cùng tài khoản, chiều, số tiền, mã đơn và thời gian gần nhau, giữ bản ghi sau để kiểm tra trước khi giao. Không gộp vĩnh viễn chỉ vì số tiền giống nhau. Phải cho kế toán xác nhận hai lần chuyển thật có chứng từ riêng.

**Nghiệm thu.** Thử cả hai thứ tự nhận, cả khi hai nguồn đến đồng thời. Với một lần chuyển, tổng phân bổ phải là 7.500đ và chưa có tác vụ giao. Với hai lần chuyển thật đã xác minh, chỉ xuất một đơn.

Mã liên quan gồm [chuẩn hóa tham chiếu](../apps/api/src/modules/payments/bank-reference.ts#L25), [tìm giao dịch liên quan](../apps/api/src/modules/payments/bank-reconciliation.ts#L37) và [phân bổ, giao hàng](../apps/api/src/modules/payments/payments.service.ts#L854).

### 02 · P0 · Hai khách có thể nhận cùng một tài khoản từ nguồn API

**Đã tái hiện khi nguồn trả trùng.** Hai khách mua cùng sản phẩm bằng hai đơn khác nhau. Nguồn giả lập trả hai mã đơn nguồn khác nhau nhưng cùng thông tin đăng nhập. Cả hai đơn đều `DELIVERED`. Có hai dòng hàng đã cấp nhưng chỉ một giá trị băm khác biệt. Đây là lỗi kiểm soát hàng từ nguồn, chưa có dữ liệu để kết luận nhà cung cấp thực tế đã trả trùng.

**Nguyên nhân.** Bộ đọc chỉ lọc trùng trong một phản hồi. Khi lưu, tác vụ chỉ kiểm tra đơn hiện tại đã có hàng chưa. Chỉ mục theo sản phẩm và mã băm không bắt buộc duy nhất.

**Cách xử lý.** Với sản phẩm bán tài khoản dùng riêng, kiểm tra trùng trong cùng giao dịch ghi hàng, có khóa hoặc ràng buộc phù hợp để xử lý cả hai đơn đồng thời. Đưa đơn sau vào `REVIEW`, bảo toàn mã mua và chi phí, báo admin, không tự mua lần nữa. Không áp quy tắc này cho nội dung dùng chung của kho vô hạn.

**Nghiệm thu.** Mô phỏng hai khách và hai lần mua đồng thời, kết quả chỉ một khách nhận hàng trùng. Đơn còn lại cần có hướng xử lý đổi hàng hoặc hoàn tiền.

Mã liên quan gồm [kiểm tra trong một phản hồi](../apps/api/src/modules/suppliers/supplier-api.ts#L327), [lưu và xếp lịch giao](../apps/api/src/modules/suppliers/supplier-fulfillment.ts#L109) và [chỉ mục kho](../apps/api/prisma/schema.prisma#L344).

## 2. Sáu vấn đề ưu tiên cao

### 03 · P1 · Đơn nguồn đã thu đủ tiền bị kẹt, không ghi nhận được hoàn

**Đã tái hiện.** Tạo đơn VietQR nguồn API 5.000đ, để đơn hết hạn, tắt sản phẩm rồi ghi nhận đủ tiền đúng mã. Đơn có `paidAt`, ở `EXCEPTION`, bản ghi mua nguồn là `QUEUED` nhưng `requestedAt` trống. Danh sách trạng thái hợp lệ rỗng. Cả ghi nhận hoàn và thử cấp lại đều bị từ chối khi sản phẩm còn tắt.

**Đề xuất.** Với mọi phương thức, cho phép ghi nhận hoàn khi chứng minh chưa gửi lệnh mua, chưa có mã đơn nguồn và không có tác vụ mua hay giao đang chạy. Khóa và kiểm tra lại trước khi ghi. Kiểm thử thêm trường hợp đã gửi lệnh nhưng chưa biết kết quả để bảo đảm vẫn phải đối soát.

Xem [điều kiện hoàn đang ưu tiên ngoại lệ Binance](../apps/api/src/modules/orders/orders.service.ts#L207), [kiểm tra sản phẩm](../apps/api/src/modules/orders/orders.service.ts#L1036) và [nhánh đã nhận tiền](../apps/api/src/modules/payments/payments.service.ts#L895).

### 04 · P1 · Cùng một tin Telegram có thể tạo cả đơn ví và đơn QR

**Đã tái hiện.** Khách có 30.000đ, bấm gần đồng thời Số dư và QR trên cùng tin cho món 15.000đ. Một đơn đã thanh toán, ví còn 15.000đ và một đơn khác vẫn chờ chuyển khoản. Lần thử chỉ ghi nhận một lần trừ ví. Nếu khách trả thêm QR, hai đơn có thể cùng được thực hiện.

**Đề xuất.** Dùng chung khóa chống tạo đơn lặp cho một lần chọn mua, ràng buộc phương thức đầu tiên đã được chấp nhận. Khi bấm nút khác, hiển thị đơn hiện có và yêu cầu xác nhận rõ nếu muốn mua thêm. Thử cả thứ tự ngược, bấm lặp cùng nút và mở tin chọn mua mới.

Xem [cách tạo khóa trên Telegram](../apps/api/src/modules/telegram/telegram.builder.ts#L1329) và [tra đơn khi thanh toán ví](../apps/api/src/modules/orders/orders.service.ts#L807).

### 05 · P1 · Kế toán mất thao tác ghép thủ công trên web

**Xác nhận qua mã và so sánh với Git.** Bản giao diện trước có nút “Ghép thủ công”. Bản hiện tại chỉ xem lịch sử và nhập giao dịch BANK. Không còn chỗ gọi API ghép từ web. Khoản thiếu mã, sai mã, thu dư hoặc tiền đến sau khi hủy có thể tồn đọng dù API vẫn hỗ trợ xử lý.

**Đề xuất.** Khôi phục thao tác trên giao dịch tiền vào còn dư, loại khoản đã nạp ví hoặc phân bổ hết. Hiển thị tiền còn lại, đơn đích, tài khoản nhận, lý do và kết quả. Thử hai kế toán cùng ghép một khoản, bảo đảm giao dịch chỉ được sử dụng trong giới hạn thực thu.

Xem [lịch sử giao dịch](../apps/web/src/pages/PaymentHistoryDialog.tsx#L101), [API ghép](../apps/api/src/modules/payments/payments.controller.ts#L250) và [quy trình đối soát](02-thanh-toan-doi-soat.md#L72).

### 06 · P1 · Đồng bộ ACB bỏ qua sai lệch khi trùng mã tham chiếu

**Đã tái hiện.** Nhập BANK 7.500đ rồi để sao kê ACB trả 15.000đ cùng mã trên cùng tài khoản. Sau đồng bộ chỉ còn bản ghi BANK 7.500đ, không phát sinh tác vụ cảnh báo. Ca thử mô phỏng sai lệch giữa hai nguồn, chưa xác định nguồn nào đúng.

**Đề xuất.** So sánh cả chiều và số tiền trước khi bỏ qua bản lặp. Nếu có chênh lệch, giữ bằng chứng hai nguồn và báo kế toán, không tự ghi đè hoặc cộng phần chênh. Kiểm thử số tiền khác, chiều khác và bản lặp giống hệt. Xem [bộ lọc sao kê ACB](../apps/api/src/modules/payments/payments.service.ts#L441).

### 07 · P1 · Tin hướng dẫn chuyển khoản cũ vẫn còn sau khi khách trả thiếu

**Đã tái hiện với Telegram giả lập.** Bot sửa tin chọn mua để hiển thị số tài khoản, số tiền 15.000đ và mã đơn, sau đó gửi ảnh QR riêng. Sau khi nhận 5.000đ, tác vụ thu hồi chỉ xóa ảnh. Tin chữ cũ không được sửa hay xóa trong lần xử lý đó. Khách vẫn có thể đọc số tiền cũ thay vì 10.000đ còn thiếu.

**Đề xuất.** Gộp thông tin vào một tin được theo dõi hoặc lưu cả hai ID. Thu hồi hoặc cập nhật cả hai khi trả thiếu, trả đủ, hủy và hết hạn. Thử cả lúc gửi ảnh chậm và khi Telegram từ chối xóa.

Xem [tin chữ](../apps/api/src/modules/telegram/telegram.builder.ts#L1596), [lưu ID ảnh](../apps/api/src/modules/telegram/telegram.builder.ts#L1777) và [xử lý chuyển thiếu](../apps/api/src/modules/payments/payments.service.ts#L863).

### 08 · P1 · Trang nâng gói có QR mẫu và hứa đối soát tự động

**Xác nhận qua mã, chỉ áp dụng cho Super Admin ở chế độ hosted.** Màn hình nâng gói dùng số tài khoản cố định và địa chỉ USDT được khai báo là dữ liệu demo. Luồng cập nhật gói ghi phương thức vào nhật ký nhưng không có bước đối chiếu khoản thu hoặc trừ ví tương ứng. Đây là trang đăng ký gói quản trị, tách biệt với đơn mua hàng của khách. Chưa xác minh chế độ đang vận hành.

**Đề xuất.** Ẩn hướng dẫn chuyển tiền và QR mẫu đến khi có hóa đơn riêng, người nhận đã xác minh và đối soát thực tế. Không dùng QR trang này để thanh toán. Xem [điều kiện mở trang](../apps/web/src/App.tsx#L164), [dữ liệu QR](../apps/web/src/pages/AccountSubscriptionPage.tsx#L1213), [nội dung hiển thị](../apps/web/src/pages/AccountSubscriptionPage.tsx#L1404) và [API đổi gói](../apps/api/src/modules/account/account.service.ts#L622).

## 3. Tám vấn đề còn lại

| Mã | Bằng chứng và tác động | Đề xuất và cách nghiệm thu |
|---|---|---|
| 09 · P2 | **Đã tái hiện.** Tắt thanh toán ví, mở Nạp tiền với SePay. [Bot vẫn đưa nội dung NAP](../apps/api/src/modules/telegram/telegram.builder.ts#L508). Chuyển 10.000đ đúng nội dung cho ra `UNMATCHED`, số dư vẫn 0đ. [Tự cộng ví](../apps/api/src/modules/payments/payments.service.ts#L698) chỉ chạy với ThueApiBank. | Phân biệt kênh tự cộng và kênh cần nhân viên xử lý trước khi khách chuyển. Tách cờ cho phép nạp khỏi cờ cho phép chi tiêu nếu cần. Thử cả nút cũ sau khi tắt. |
| 10 · P2 | **Đã tái hiện.** [Cấu hình](../apps/api/src/modules/payments/payments.controller.ts#L172) cho phép ghi chú `NAP 12345`. Khách trả đủ 15.000đ theo [đúng nội dung QR](../apps/api/src/modules/payments/payment-settings.ts#L140). [ThueApiBank nhận diện cả mã đơn và nạp ví](../apps/api/src/modules/payments/payments.service.ts#L743), giao dịch `UNMATCHED`, đơn vẫn chờ. | Chặn ghi chú trùng cú pháp nạp ví, cảnh báo cấu hình cũ. Giữ khoản mơ hồ để đối soát, không tự chọn người nhận. |
| 11 · P2 | **Đã tái hiện.** Đổi nhãn đơn hết hạn sang “Đang xử lý”. [Bộ lọc hết hạn](../apps/api/src/modules/orders/admin-status.ts#L39) trả 0 kết quả cho mã đó. Đổi lại `EXPIRED` bị [API](../apps/api/src/modules/orders/orders.controller.ts#L49) trả 400. | Thêm thao tác xóa nhãn, tách lọc trạng thái hệ thống và nhãn quản trị. Thử cả đơn `EXCEPTION` đã nhận tiền. |
| 12 · P2 | **Đã tái hiện nội dung gửi ra.** Sản phẩm kho vô hạn dài 5.000 ký tự được giao lần đầu bằng tệp. [Mở lại lịch sử](../apps/api/src/modules/telegram/telegram.builder.ts#L1661) tạo tin 5.176 ký tự, không có nút tải. [Hàm tải](../apps/api/src/modules/telegram/telegram.builder.ts#L1814) chỉ đọc tài khoản kho. Chưa thử phản hồi của Telegram thật. | Dùng chung quy tắc gửi tệp với [lần giao đầu](../apps/api/src/modules/telegram/outbox.worker.ts#L514), lấy bản nội dung lưu theo đơn. Bảo đảm phần tóm tắt cũng ngắn khi mẫu giao dài. Thử mở lại sau khi shop sửa sản phẩm. |
| 13 · P2 | **Qua mã.** [Phản hồi hỗ trợ](../apps/api/src/modules/tickets/tickets.service.ts#L283) chuyển ticket sang chờ khách trước khi gửi. [Tin HTML](../apps/api/src/modules/telegram/outbox.worker.ts#L244) chèn trực tiếp văn bản admin. Khi gửi thất bại cuối cùng, ticket có thể tiếp tục chờ khách dù họ chưa nhận tin. | Mã hóa ký tự HTML hoặc gửi văn bản thuần. Hiện tình trạng gửi, trả ticket về cần xử lý khi thất bại. Thử nội dung có dấu góc, lỗi 403 và hết số lần thử. |
| 14 · P2 | **Qua mã.** [Nhập giờ sao kê](../apps/web/src/pages/PaymentHistoryDialog.tsx#L177) dùng múi giờ máy, [lịch sử](../apps/web/src/pages/PaymentHistoryDialog.tsx#L24) hiển thị giờ Việt Nam. Máy đặt UTC nhập 10 giờ theo sao kê Việt Nam sẽ hiển thị 17 giờ, có thể bị [từ chối do thời gian tương lai](../apps/api/src/modules/payments/payments.controller.ts#L243). | Ghi rõ GMT+7 và chuyển đổi đầu vào theo múi giờ đã chọn. Thử cùng một giao dịch trên máy UTC và GMT+7. |
| 15 · P2 | **Qua mã.** Một số nút [hủy đơn](../apps/web/src/pages/OrdersPage.tsx#L690) và [gửi lại](../apps/web/src/pages/OrdersPage.tsx#L766) không kiểm tra quyền thao tác. SUPPORT có thể xem đơn nhưng [API giới hạn thao tác kế toán](../apps/api/src/common/guards/bot-access.ts#L4). | Tắt hoặc ẩn theo quyền từ API và trạng thái thực tế, giữ kiểm tra phía máy chủ. Thử OWNER, ACCOUNTANT và SUPPORT. |
| 16 · P2 | **Qua mã.** [Mã đơn ngoài VietQR](../apps/api/src/modules/orders/orders.service.ts#L112) dùng 3 byte ngẫu nhiên cho mỗi bot. [Cột mã đơn là duy nhất](../apps/api/prisma/schema.prisma#L422). [Nhánh thanh toán ví](../apps/api/src/modules/orders/orders.service.ts#L840) không thử lại khi trùng mã. Có thể lỗi tạo đơn khi số đơn tăng. | Tăng độ dài phần ngẫu nhiên, thử lại có giới hạn khi chính mã đơn bị trùng và giữ khóa chống tạo lặp. Ép trùng mã trong kiểm thử rồi xác nhận chỉ trừ ví một lần. |

## 4. Hoàn tiền, đổi hàng và đối chiếu cuối ngày

- **“Đã hoàn tiền” là thao tác ghi nhận.** Nó lưu trạng thái và nhật ký sau khi nhân viên đã hoàn bên ngoài. Nút này không chuyển khoản hoặc tự cộng lại ví. Với khoản dư chưa phân bổ, phải theo dõi riêng. Xem [quy trình đang áp dụng](02-thanh-toan-doi-soat.md#L7) và [mã ghi nhận](../apps/api/src/modules/orders/orders.service.ts#L259).
- **Đổi bảo hành và gửi lại.** Các ca có sẵn kiểm tra đổi hàng đồng thời, cách ly hàng đã xuất sau hoàn và gửi lại hàng đã cấp. Khi gửi thất bại, kiểm tra trạng thái tác vụ và dùng lại đơn hoặc ticket gốc để tránh cấp thêm hàng.
- **Đối chiếu doanh thu.** [Dashboard](../apps/api/src/modules/dashboard/dashboard.service.ts#L120) cộng theo ngày thanh toán cho các đơn hiện còn ở `PAID` hoặc `DELIVERED`. Hoàn vào ngày sau làm thay đổi số kỳ trước. Không dùng riêng biểu đồ này để chốt dòng tiền ngày hoàn. Đối chiếu sao kê, phân bổ, chứng từ hoàn và nhật ký.

## 5. Căn cứ kiểm thử và giới hạn

Mốc rà soát là nhánh `main`, HEAD `16207dd3b2f918cf61e0f5eda553083aefe9908f`, gồm cả thay đổi chưa commit và tệp mới tại thời điểm kiểm tra. Ba agent đọc độc lập các luồng thanh toán, giao hàng và giao diện. Phiên này không có công cụ Codex Security, nên báo cáo dựa trên đối chiếu mã và thử nghiệm cục bộ.

| Hạng mục | Kết quả |
|---|---|
| Build shared, API, web | Thành công. Vite cảnh báo gói JavaScript admin vượt 500 kB sau thu nhỏ. |
| Vitest đơn vị | 133/133 đạt trên 23 tệp sau khi cập nhật bản sao lần cuối. |
| Tích hợp hiện có | PostgreSQL 17 riêng, dữ liệu mẫu, trigger kho và ràng buộc sau khi tạo schema. Một lượt đạt 63/65, hai ca Nastele và RoboticVN còn ở `PAID` khi kiểm tra. Chạy lại cùng bộ không sửa mã đạt 65/65 trên 6 tệp. |
| Kiểm tra độ ổn định | Trong bản thử riêng, chủ động đặt tác vụ đến hạn trước khi gọi bộ xử lý, 6/6 ca nguồn đạt ở cả 3 lượt. Có dấu hiệu phụ thuộc thời điểm trong [hàm kiểm thử giao hàng](../apps/api/src/test/suppliers-e2e.spec.ts#L196). Chưa đủ bằng chứng kết luận hai nhà cung cấp bị lỗi khi vận hành. |
| 10 ca bổ sung | Xác nhận được hành vi bất thường ở các mục 01, 02, 03, 04, 06, 07, 09, 10, 11 và 12. Các ca này chỉ chạy trên bản sao, chưa thêm vào bộ kiểm thử của dự án. |

Đã mô phỏng Telegram, ngân hàng, ví ngoài và nhà cung cấp. Không truy cập cơ sở dữ liệu bán hàng, không dùng tiền thật và không kiểm tra trực tiếp trình duyệt hay tài khoản vận hành. Các quan sát về giao diện dựa trên mã và hợp đồng API. Kết quả không chứng minh hệ thống hết lỗi.

**Điều kiện đề xuất trước khi mở bán.** Sửa P0, kiểm thử lại toàn bộ P1 áp dụng cho cấu hình sử dụng, chuyển 10 ca tái hiện thành kiểm thử hồi quy với kết quả mong đợi sau sửa. Sau đó đối chiếu theo từng đơn trên môi trường thử của cổng, từ số tiền nhận, số dư ví, số hàng xuất đến tin khách thực nhận và chứng từ hoàn. Chỉ bật các kênh đã xác minh.
