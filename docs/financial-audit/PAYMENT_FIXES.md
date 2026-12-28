# Thu ngân hàng và Binance

## Một khoản thu chỉ cấp một lần

Điểm vào chính ở `apps/api/src/modules/payments/payments.service.ts`. recordBank, receive và pollThueApiBankAcb đi qua xử lý biên lai. Khóa giao dịch PostgreSQL theo BIN, tài khoản chuẩn hóa và chiều tiền. Thao tác với biên lai có sẵn khóa dòng cha trước khi kiểm tra liên kết ví, đơn và phiếu hoàn. Dùng mã gốc, mã thay thế và dữ liệu nguồn, không gộp hai khoản chỉ vì cùng mệnh giá. Khi chưa đủ căn cứ, giữ để đối chiếu. Một lần retry không gỡ trạng thái giữ.

- Với khoản thu R, phân bổ A, tiền đã cấp ví W và phần hoàn chưa gắn đơn U, yêu cầu A + W + U ≤ R. Khoản đã cấp ví không dùng cho đơn hoặc hoàn ngân hàng. Hoàn gắn đơn nằm trong phần phân bổ tương ứng. Không cộng phần hoàn này vào A lần nữa.
- Ví dụ nhận 120.000đ, gán 100.000đ cho đơn thì chỉ còn 20.000đ có thể hoàn không gắn đơn. Nếu đơn được đảo và hoàn đủ 100.000đ thì tổng chi tối đa là 120.000đ. Không mở lại 100.000đ cho đơn khác.
- Thiếu tiền giữ ở đơn, thanh toán nhiều lần cộng dồn các biên lai độc lập. Thừa tiền chỉ dùng phần còn lại. Giao dịch muộn của đơn hủy cần xử lý riêng. Đơn đủ tiền nhưng chưa cấp được hàng đi vào EXCEPTION để đối soát.

## Thao tác của kế toán

Trong lịch sử thanh toán, chọn biên lai chưa dùng, đối chiếu khách và nạp ví theo biên lai. API tương ứng là `POST /api/admin/payments/transactions/:id/credit-wallet?bot_id=N`. Gửi telegramUserId, amountVnd, expectedBalance dưới dạng chuỗi số, requestId là UUID và reason. Giữ cùng requestId khi thử lại. Kiểm tra toàn bộ khoản nhận, nội dung NAP, số dư dự kiến và quyền trên bot. Không tách phần thừa thành khoản nạp thủ công theo đường này.

Nếu từng cộng tay trước đó, kiểm tra mã chứng từ và cửa sổ ±24 giờ theo ví và số tiền. Khoản nghi trùng bị giữ. OWNER chỉ xác nhận độc lập khi có hai chứng từ thật. Không suy ra thiệt hại từ kết quả dò, không yêu cầu khách chuyển lại. Khi gặp xung đột HTTP 409, tải lại biên lai và sổ ví trước khi quyết định.

Tắt vietQrEnabled dừng phát hành QR. Bật autoCreditPaused chặn tự ghép và tự ghi có từ luồng ngân hàng mới, vẫn tiếp nhận bằng chứng cho mã đã phát hành. Mở lại không tự giải phóng lịch sử tồn đọng. Các cờ trên không đóng băng toàn bộ hoạt động ví, Binance hoặc worker.

## Hợp đồng nguồn

| Nguồn | Áp dụng trong mã | Giới hạn |
|---|---|---|
| BANK | Kế toán chọn kênh, nhập ngày, tham chiếu, nội dung và số tiền. Khóa cùng phạm vi với nguồn tự động | Cần đối chiếu sao kê gốc, không dùng số tiền làm ID |
| [SePay](https://docs.sepay.vn/tich-hop-webhooks.html) | Kiểm chữ ký và thời gian trên thân yêu cầu gốc. Kiểm gateway, tài khoản, chiều và mã | Phải dùng đúng chế độ chữ ký và quy ước tài khoản phụ của kênh |
| [Pay2S](https://developer.pay2s.vn/docs/webhook/khai-niem/) | Bearer theo kênh, đọc từng dòng và kiểm accountNumber cùng gateway. Bỏ qua subAccount khi kiểm đích | Không chấp nhận trường phụ thay cho tài khoản nhận |
| [ThueApiBank](https://docs.thueapibank.vn/webhook-ngan-hang) | So trường xác thực signature với bí mật kênh, kiểm type, transactionID, amount, description và thời gian. Dòng lịch sử ACB đi cùng cơ chế khóa | Không gán ý nghĩa cho trường đích ngoài mẫu hỗ trợ. Có accountNumber, bankCode hoặc bankBin thì giữ để kiểm tra, kể cả khi BANK đã ghi nhận trước |

Tài liệu [API ThueApiBank](https://docs.thueapibank.vn/tai-lieu-api) là cơ sở để kiểm tra cấu hình token từng tài khoản. Đọc được lịch sử chỉ chứng minh khả năng đọc. F04 vẫn mở cho đến khi đối chiếu quan hệ giữa cấu hình kênh, tài khoản và mẫu nhận đã ẩn dữ liệu. Không gọi nhà cung cấp thật trong kiểm thử.

Thông báo đã xác thực nhưng cũ, sai đích hoặc có mâu thuẫn được xử lý theo loại, có thể lưu dấu băm BANK_REPORT_HELD thay cho biên lai dùng được. Lịch sử tự động ACB và nhập BANK vẫn có cửa sổ 15 ngày. Các khoản ngoài cửa sổ cần truy nguyên sao kê gốc. Dọn lịch sử giữ các liên kết tài chính, mã cần chống trùng và trường hợp chờ xử lý, có thể rút gọn nội dung nhạy cảm của dòng đã xong. Đây không phải kho lưu bản gốc đầy đủ của nhà cung cấp.

## Xác minh Binance

`binance-history.ts` kiểm thời gian báo giá, trạng thái nhận, số lượng Decimal, USDT, phương thức, mạng và địa chỉ hoặc UID. `binance-conflicts.ts` chuẩn hóa mã, khóa liên bot, tìm đơn và yêu cầu nạp cùng đích, số tiền và khoảng thời gian. Dùng cả mã nạp nhà cung cấp khi có.

1. Không chấp nhận TxID công khai, ID Telegram hoặc mã đơn làm chứng từ độc lập duy nhất. Chỉ nhập mã tham chiếu tới hồ sơ xác minh, không nhập khóa hay ảnh giấy tờ. Lưu dấu băm.
2. Khi có nhiều ứng viên, BINANCE_AMBIGUOUS_RECEIPT yêu cầu chọn lại đúng đích. BINANCE_SECOND_REVIEW cho biết đã lưu lần kiểm tra đầu và chưa cấp tiền hoặc hàng.
3. Người thứ hai còn quyền trên bot phải kiểm cùng đích, bằng chứng và tập ứng viên trong 24 giờ. Nếu thay đổi, xác minh lại. Một mã đã dùng cho ví bị chặn ở đơn và ngược lại.
4. Đối chiếu hồ sơ độc lập vẫn thuộc trách nhiệm kế toán. Không thực hiện rút tài sản, đặt lệnh hoặc chuyển tiền.
