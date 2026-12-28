# Hoàn tiền, kho và ngày ghi sổ

## Quy trình chung

Phân biệt trạng thái đơn, phiếu REQUESTED, quyết định REJECTED hoặc COMPLETED và bằng chứng đã chi. Khóa đối tượng gốc. Tải lại phần còn có thể hoàn, quyền người thao tác và kết quả lần gửi trước. Người lập không tự duyệt. Gửi lại cùng quyết định không tạo khoản trả mới. Thay số tiền, mã chứng từ hoặc tác nhân phải bị từ chối.

| Đường hoàn | Điều kiện | Ghi nhận |
|---|---|---|
| Ngân hàng | Phần chưa gán còn nguyên hoặc toàn phần đã gán cho từng đơn có nhật ký đảo khớp. Không có liên kết ví hay tranh chấp chưa giải quyết | Kiểm mã chi, số thực chi, thời điểm, người duyệt. Lưu refund_settlements với dấu băm |
| Ví POINTS | Có bút toán mua đúng đơn, đúng người và số tiền. Không còn lệnh giao hay mua nguồn đang hoạt động | Duyệt, đảo đơn, trả lại đúng ví và ghi WALLET_REFUND cùng transaction |
| BINANCE_USDT | Đơn đã ghi nhận đảo, một khoản nhận đã xác minh khớp phân bổ, số USDT và phương thức gốc | Ghi hai sự kiện trong usdt_refund_events, kiểm số thập phân, mã chi khác khoản nhận và ngày chi |

API `/api/admin/payments/refunds` xử lý ngân hàng. Nhánh `/wallet/:orderId` và `/wallet/:orderId/:id/decision` xử lý phiếu theo phương thức đơn. Với ngân hàng hoặc USDT, kế toán xác minh khoản đã trả bên ngoài. Hệ thống không gửi lệnh chi. Mã tham chiếu hợp lệ và người duyệt thứ hai chưa chứng minh đúng người thụ hưởng. Phải giữ sao kê hoặc xác nhận chuyển tiền độc lập.

## Các mốc không được đánh đồng

- Ngày yêu cầu lấy từ phiếu hoặc sự kiện REQUESTED. paidAt lấy từ chứng từ thực chi, không trước khoản nhận và không ở tương lai.
- Duyệt ngân hàng chụp thời điểm cập nhật quyết định vào approved_at. Ngày accounting_date theo ngày Việt Nam của khoản chi. Dữ liệu cũ thiếu settlement dùng quy tắc tương thích dựa trên updatedAt, cần rà riêng.
- Với đơn ghi nhận đảo sau 0 giờ, nếu chứng từ cho thấy đã chi lúc 23 giờ 59 ngày trước thì hạch toán ngày trước đúng một lần. Trạng thái đảo phải có thật. Trường hợp chi ngày sau được phân tách khỏi kỳ trước.
- Phiếu ví có hiệu lực lúc ghi bút toán. USDT tính khoản ra theo paid_at. Từ chối ghi lùi ngày chi vào kỳ đã chốt. Nghiệp vụ điều chỉnh thu muộn F07 chỉ bao phủ tiền vào ngân hàng. Chứng từ chi phát hiện sau chốt hoặc lịch sử USDT ngoài kỳ cần quy trình kế toán riêng, không sửa snapshot hay nhập ngày giả.

## Giao và hoàn

Khi còn thanh toán thiếu, xác nhận đúng khoản đã phân bổ. Đơn hủy hoặc hết hạn vẫn giữ quyền đối soát của khách. Không tái sử dụng khoản đã giữ cho phiếu chưa bị từ chối. Tiền đến sau hoàn cần đối chiếu như một biên lai mới.

Đơn ACCOUNT_POOL đã thu đủ nhưng chưa xuất chỉ được miễn kiểm tra số hàng đã bán khi có PAID_POOL_NOT_ISSUED khớp sản phẩm, số lượng và số tiền, tiếp theo là nhật ký đảo EXCEPTION, không có dòng hàng hay lệnh giao và đủ bằng chứng hoàn. Nếu đã xuất, cách ly hàng bằng DEFECTIVE, giữ liên kết và dấu thời gian. Không bán lại tài khoản có khả năng đã được đọc.

Nếu Telegram ngắt sau khi đã gửi yêu cầu, không suy đoán gửi thất bại để phát lại bí mật. Nếu nhà cung cấp có thể đã trừ tiền, tra lại theo mã lần mua trước, giữ REVIEW nếu chưa rõ. Chỉ phát hành lại khi có bằng chứng xác nhận. Xem các ca 7, 10–19 trong [ma trận nghiệm thu](TEST_RESULTS.md).
