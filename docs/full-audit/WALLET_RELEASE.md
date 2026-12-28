# O5 — Chống cộng ví đối tác nhiều lần

## Thay đổi trong mã nguồn

Lệnh `POST /api/admin/partner-api/:id/topup` yêu cầu một UUID v4 ổn định cho mỗi khoản nạp. Client có thể truyền trường JSON `requestId` hoặc header HTTP `Idempotency-Key`. Nếu gửi cả hai, hai giá trị phải giống nhau sau khi bỏ phân biệt chữ hoa và chữ thường. Thiếu mã, mã không hợp lệ hoặc hai mã khác nhau sẽ bị từ chối với HTTP 400 trước khi thay đổi số dư.

Khi cùng quản trị viên gửi lại cùng mã cho cùng đối tác với số tiền và ghi chú đã chuẩn hóa giống nhau, API trả thông tin đối tác với **số dư hiện tại**. Số dư này có thể khác số dư ngay sau lần nạp ban đầu nếu giữa hai lần gọi đã có giao dịch khác. Nếu thay số tiền hoặc nội dung ghi chú, API trả HTTP 409. Khóa ví, kiểm lịch sử, cập nhật số dư, ghi bút toán và audit nằm trong cùng transaction. Không cần migration.

## Phạm vi tương thích

- Web hiện tại gọi `wallet-adjustments` trong `apps/web/src/pages/partners/WalletDialog.tsx`, đã có UUID và số dư dự kiến. Không cần đổi giao diện.
- Endpoint `topup` là chức năng quản trị dành cho chủ bot. Không thay đổi giao thức đặt hàng của Partner API v2. Không tìm thấy client gọi `topup` trong mã ứng dụng web, scripts hoặc packages của repo.
- **Client bên ngoài không gửi mã sẽ nhận HTTP 400.** Không thể dựa vào cùng số tiền, ghi chú hoặc thời gian để xác định hai giao dịch có cùng ý định. Có thể giữ nguyên JSON cũ nếu client bổ sung header. Không tạo UUID mới tại proxy cho mỗi lần thử.
- Phạm vi chống lặp là bộ ba đối tác, quản trị viên và mã yêu cầu. Hai quản trị viên khác nhau, hai đối tác khác nhau hoặc hai mã khác nhau là các yêu cầu độc lập. API không tự phát hiện hai người cùng nạp theo một biên lai ngoài hệ thống.

## Trước khi mở nhận tiền

1. Lập danh sách client quản trị bên ngoài và kiểm tra proxy chuyển tiếp header. Dừng lệnh nạp cũ chưa rõ kết quả. Đối chiếu chúng với lịch sử ví trước khi tạo bất kỳ mã mới nào. Bút toán cũ thiếu mã không thể truy hồi tự động bằng UUID mới.
2. Tạo và lưu UUID trước lần gửi đầu, gắn với yêu cầu nghiệp vụ. Dùng lại cùng UUID, đối tác, người thao tác, số tiền và ghi chú sau timeout hoặc khi kết nối lại. Không đổi người hoặc tự tạo mã khác khi nhận HTTP 409. Tra lịch sử trước khi quyết định.
3. Chạy riêng trên môi trường giả các ca trong `sepay-e2e.spec.ts` và `partner-api-e2e.spec.ts`. Ca HTTP mới gửi 100 lần theo 10 lô, mỗi lô 10 yêu cầu đồng thời xen kẽ header và JSON, kiểm đúng một bút toán và một audit. Kiểm thêm sai mã, thiếu mã, thay nội dung và nạp cùng số tiền bằng mã mới. Ca service kiểm ví chung, ví riêng và phát lại sau khi số dư về mốc cũ. Kết quả chạy thuộc báo cáo tích hợp của đợt này.
4. Dừng các tiến trình phiên bản cũ trước chuyển phiên bản. Nếu có lỗi, chặn đường dẫn nạp cũ tại cổng vào trước khi quay lui, giữ nguyên lịch sử và dùng luồng điều chỉnh đã kiểm chứng. Không mở lại phiên bản chấp nhận nạp thiếu mã yêu cầu trong thời gian chờ xử lý.
