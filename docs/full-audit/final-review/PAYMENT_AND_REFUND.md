# Chứng từ hoàn tiền nội địa

Mỗi phiếu ghi nhận một khoản đã chi bên ngoài hệ thống. Lập hoặc duyệt phiếu không chuyển tiền, cộng ví, tạo đơn, gửi Telegram hay giao hàng. Kế toán phải xác minh giao dịch ngân hàng độc lập. Ngày chi trong sổ dùng ngày duyệt theo UTC+7. Phải thống nhất cách xử lý khi ngày chi thực khác ngày duyệt trước khi sử dụng.

## Hợp đồng HTTP

Cả ba API yêu cầu phiên quản trị còn hiệu lực, bot_id và transaction_id trong query. ID và VND trong payload là chuỗi số nguyên. OWNER và ACCOUNTANT của bot hoặc Super Admin được thao tác. Người lập không được duyệt hay từ chối phiếu của chính mình, kể cả Super Admin.

| HTTP | Dữ liệu | Kết quả |
|---|---|---|
| GET /api/admin/payments/refunds | Hai ID ở query | parts theo từng đơn và phần chưa gán, refunds, lý do chặn và quyền quyết định |
| POST /api/admin/payments/refunds | requestId UUID v4, orderId dạng chuỗi hoặc null, amountVnd và reason | Tạo REQUESTED hoặc trả lịch sử hiện tại nếu gửi lại đúng dữ liệu |
| POST /api/admin/payments/refunds/:id/decision | COMPLETED kèm bankRefCode hoặc REJECTED kèm reason trong trường decision và trường tương ứng | Chuyển trạng thái một lần. Phát lại cùng người và nội dung không nhân đôi audit |

Phiếu cho đơn yêu cầu trạng thái REFUNDED và audit ORDER_RECORD_STATUS khớp tổng đã phân bổ. Theo quy tắc đang có, hoàn đủ một phần tại một thời điểm. Không chia nhỏ tùy ý trong cùng phần. orderId null chỉ dành cho phần thu chưa gán thực sự. Mỗi phần chỉ có một phiếu chưa từ chối. Mã chi chuẩn hóa chữ hoa, so sánh ký tự chính xác, cho phép tách cùng chứng từ trên các phần khác nhau của cùng biên lai trong một ngày Việt Nam. Không so khớp ký tự gạch dưới theo mẫu.

## Đồng thời và mất phản hồi

- Khóa tài khoản nhận, biên lai rồi khóa các đơn theo ID trước khi xét trạng thái. Khóa giao dịch theo bot và requestId khi lập, theo mã chi khi duyệt. Ghi phiếu và audit cùng transaction. Lịch sử audit cung cấp dấu chống lặp, cần giữ nguyên cả khi chuyển hệ thống.
- Sau timeout, GET lại đúng bot và biên lai. Giữ nguyên UUID, người lập và dữ liệu nếu cần gửi lại cùng yêu cầu. Nếu đã duyệt, không chi lại. UI tắt tự retry. Khi thấy 409, đối chiếu trạng thái mới trước khi thao tác. Không diễn giải lỗi kết nối là chưa ghi.
- Đã nạp ví hoặc đang tranh chấp thì chặn dùng lại. Nếu bằng chứng nghi trùng đến muộn, người khác vẫn có thể từ chối phiếu cũ. Biên lai DUPLICATE cũ thiếu kết luận cần người có quyền xác minh. Khoản mới có tham chiếu độc lập đến đơn đã trả đủ được giữ chưa gán.
- Xem [12 ca HTTP](../../../apps/api/src/test/refund-e2e.spec.ts), [kiểm tra chéo](../../../apps/api/src/test/qa-regression-e2e.spec.ts) và [T19](../../../apps/api/src/test/ledger-daily-e2e.spec.ts). Giới hạn còn lại gồm đối chiếu mã chi với sao kê ngoài, quy tắc giờ cắt sổ và bộ chứng từ cũ thiếu audit.
