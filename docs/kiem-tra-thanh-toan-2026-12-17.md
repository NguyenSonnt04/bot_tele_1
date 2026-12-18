# Kết quả rà soát thanh toán, giao hàng và bảo hành

Ngày 17/12/2026. Phạm vi gồm mã nguồn trong thư mục làm việc, kể cả thay đổi chưa commit. Ba agent rà soát độc lập và theo từng nghiệp vụ, sau đó sửa và kiểm tra chéo. Codex Security ghi nhận 1 lỗi nghiêm trọng, 2 lỗi mức cao và 7 lỗi mức trung bình ở phiên bản trước sửa. Bảng dưới đây mô tả các thay đổi đã kiểm tra sau lần quét đó.

| Phát hiện | Cách xử lý | Kiểm thử chính |
|---|---|---|
| Mật khẩu quản trị mặc định | Tạo ngẫu nhiên khi cài mới, chặn mật khẩu đã công khai, bỏ mật khẩu điền sẵn | `admin-security.spec.ts`, khởi tạo hai lần trên PostgreSQL riêng |
| Khóa JWT mẫu và tự cấp phiên cũ | Yêu cầu khóa riêng và phiên hợp lệ do đăng nhập tạo | `admin-security.spec.ts`, `bot-access-e2e.spec.ts` |
| Nhân viên kho xem được hàng đã giao | Kiểm tra trạng thái dưới khóa, giới hạn xem theo vai trò và ghi nhật ký | `accounts.service.spec.ts` |
| Lộ mã hàng qua gợi ý tìm kiếm | Bỏ trường gợi ý thô trong dữ liệu trả về, hạn chế tìm hàng đã bán | `accounts.service.spec.ts`, rà lại API đơn và ticket |
| Lưu đè số dư ví | So sánh số dư khi mở biểu mẫu với số dư tại thời điểm cập nhật, ghi nhật ký cùng giao dịch | `bot-access-e2e.spec.ts` |
| Giá trừ ví khác báo giá | Kiểm tra giá trong giao dịch, yêu cầu xác nhận lại khi dùng nút cũ | `sepay-e2e.spec.ts` |
| Đổi bảo hành trùng | Khóa đơn và ticket, kiểm hạn, cách ly tài khoản cũ một lần | `inventory-e2e.spec.ts` |
| Gửi hàng sau hoàn | Chặn ghi nhận hoàn khi đang giao hoặc đổi, kiểm lại người nhận và trạng thái, cách ly hàng đã cấp | `inventory-e2e.spec.ts`, `order-status.spec.ts` |
| Telegram tự bỏ chặn | Tách chặn quản trị khỏi lỗi gửi Telegram. Kiểm tra trước khi mua, liên kết web hoặc cấp quà | `community-e2e.spec.ts`, `sepay-e2e.spec.ts` |
| Một khách chiếm hết mức MoMo | Giới hạn 5 mức chưa trả trong dải 99đ của khách. Quy tắc chờ qua ngày đã được cập nhật ngày 18/12 ở phần dưới | `sepay-e2e.spec.ts` |

## Kiểm tra bổ sung

- 62 kiểm thử đơn vị và 40 kiểm thử tích hợp đạt. Build thư viện dùng chung, API và web thành công. Kiểm tra khoảng trắng bằng `git diff --check` đạt. Vite cảnh báo kích thước gói quản trị và Node cảnh báo thư viện phụ thuộc dùng `punycode`.
- 30 lượt đặt đồng thời tranh 5 tài khoản cuối chỉ giữ được 5 tài khoản. Thử gửi lại hàng bảo hành sau lỗi Telegram không xuất thêm kho. Nội dung kho vô hạn được lưu mã hóa theo đơn mới, kể cả khi người bán sửa sản phẩm trước khi giao.
- Kiểm tra nạp ví, thao tác xóa khách và bot, mã tham chiếu trùng, chuyển nhiều đợt, thanh toán đến muộn, QR thay đổi trong lúc gửi ảnh, ghi nhận hoàn phần đã thu và thông báo hết hạn. Kiểm tra website theo dõi đúng đơn khi cùng khách có nhiều đơn chờ. Kiểm tra làm tròn USDT bằng số nguyên.
- Kiểm tra nâng cấp cờ chặn với dữ liệu mô phỏng gồm chặn thủ công, bỏ chặn và Telegram 403. Chạy lại bước nâng cấp không làm thay đổi kết quả.

## Cập nhật MoMo ngày 18/12/2026

Giữ phần cộng 1–99đ khi tạo QR MoMo và giới hạn 5 mức chưa trả cho mỗi khách trong dải đang xét. Đơn hàng và nạp ví có thể dùng lại cùng một tổng tiền sau 10 phút nếu đã tất toán và xác minh được thời điểm giao dịch. Không thay đổi giá thanh toán bằng số dư ví. Xem [quy tắc cấp lại và đối soát](02-thanh-toan-doi-soat.md#momo-qua-thueapibank-acb).

- Trước khi tách phương thức, 67/67 kiểm thử đơn vị và 41/41 kiểm thử tích hợp đạt trên PostgreSQL 17 riêng.
- [Kiểm thử đơn vị](../apps/api/src/modules/payments/momo-amount.spec.ts) kiểm tra mốc ngay trước và đúng 10 phút, hai định dạng giờ ngân hàng, đơn trả nhiều lần, giao dịch trùng giây tạo hoặc hết hạn QR và dữ liệu đến sau nửa đêm.
- [Kiểm thử tích hợp](../apps/api/src/test/sepay-e2e.spec.ts) mô phỏng 99 đơn giá 50.000đ đã trả đủ. Khi cả 99 mức còn trong thời gian chờ, khách cần chọn ngân hàng hoặc đợi. Sau khi mô phỏng hết thời gian chờ của mức 50.001đ, lần thanh toán thứ 100 nạp ví và lần thứ 101 thanh toán đơn mới bằng cùng số tiền. Bản ghi trùng không làm tăng số dư lần hai. Bản ghi thiếu giờ hoặc đến trễ với thời điểm cũ không được tự ghép vào QR cấp lại.
- Riêng thay đổi ngày 18/12 dùng dữ liệu giao dịch đã lưu, không cần thêm cột hoặc biến môi trường. Khi cập nhật API, kiểm tra định dạng thời gian thực tế từ ACB và theo dõi các khoản chưa ghép trong **Thanh toán**.

## Tách Banking và MoMo ngày 18/12/2026

Đã tách [phương thức tạo QR](02-thanh-toan-doi-soat.md#chọn-ngân-hàng-hoặc-momo-khi-mua-hàng) trên web và bot. Máy chủ lưu lựa chọn tại `productSnapshotJson.checkout.qrMethod`. Đơn mới mặc định dùng `BANKING`, chỉ `MOMO` mới cộng 1–99đ. Đơn cũ giữ nguyên giá và mã chuyển khoản. ZaloPay chờ xác minh sao kê thực tế. Không cần thay đổi schema riêng cho lần tách này. Cập nhật đồng thời API và web để giao diện khớp quy tắc tính tiền.

Ba agent rà soát API, web và Telegram. Đợt kiểm tra cuối đạt **71/71 kiểm thử đơn vị, 42/42 kiểm thử tích hợp**. Build thư viện dùng chung, API và web thành công.

| Trường hợp | Kết quả |
|---|---|
| Cùng một phiên web gửi hai lựa chọn đồng thời hoặc bấm hai nút QR trên cùng tin Telegram | Chỉ có một đơn. Yêu cầu đổi phương thức bị chặn sau khi đã tạo QR. |
| MoMo tắt, khách giữ 5 mức hoặc cả 99 mức đang bận | Yêu cầu MoMo bị từ chối trước khi tạo đơn. Khách vẫn có thể chọn Banking theo giá gốc. |
| Chọn Banking rồi quét bằng ví làm mất mã | Không tự ghép theo số tiền cho đơn Banking. Nếu chuyển đúng mã đơn và đủ tổng của QR MoMo bằng ngân hàng, hệ thống vẫn ghi nhận. |
| Phần còn thiếu của đơn ngân hàng trùng số tiền MoMo | Ngăn ghép nhầm cả khi giao dịch đến trễ sau khi đơn ngân hàng đã trả đủ. Thời gian chờ được kiểm tra tại thời điểm chuyển nếu có giờ ngân hàng. |
| Web mất kết nối hoặc khách trả thiếu | Ẩn QR khi không xác minh được trạng thái. Khi trả thiếu, hiển thị số tiền còn lại và yêu cầu dùng ngân hàng với mã đơn. |
| QR trước cập nhật | Kiểm thử giao dịch có phần định danh cũ khi đã tắt tạo QR MoMo mới. Admin phân biệt QR cũ với phương thức khách chọn cho đơn mới. |

Kiểm tra giao diện trên Edge với API mô phỏng ở chiều rộng 360px và 1280px. Đã thử giữ lựa chọn khi tải lại, số tiền trên QR, thanh toán bổ sung, lỗi kết nối và hết mức. Kiểm tra danh sách và chi tiết đơn của admin ở chiều rộng 1366px với dữ liệu giả lập. Các kiểm thử trình duyệt này được chạy riêng ngoài bộ kiểm thử tự động nêu trên.

## Giới hạn và triển khai

Kiểm thử dùng PostgreSQL 17 riêng và mô phỏng Telegram, cổng thanh toán, nhà cung cấp. Chưa kiểm tra sao kê, đơn lịch sử, cấu hình thực tế hoặc giao dịch tiền thật. Chưa triển khai lên hệ thống đang bán hàng.

Hoàn tiền trên admin chỉ ghi nhận sau khi đã hoàn bên ngoài. Khi cổng thanh toán thiếu mã tham chiếu, dùng lại mã hoặc MoMo bỏ nội dung chuyển khoản, đối chiếu sao kê trước khi cấp hàng hoặc trả tiền. Nếu nhà cung cấp không xác nhận kết quả, kiểm tra giao dịch gốc trước khi đặt lại. Telegram có thể đã nhận tin dù kết nối bị ngắt trước khi phản hồi.

Đọc [hướng dẫn nâng cấp và đăng nhập](admin-access.md) và [quy trình thanh toán, hoàn tiền](02-thanh-toan-doi-soat.md) trước khi cập nhật. Cần triển khai API và web cùng phiên bản. Đơn kho vô hạn cũ chưa lưu bản nội dung riêng cần được đối chiếu trước khi sửa nội dung sản phẩm.
