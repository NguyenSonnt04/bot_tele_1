# Rà soát tài chính BotDesk · 27/12/2026

**NO-GO cho tiền thật.** Số liệu dưới đây chỉ thuộc môi trường giả lập độc lập. Không có kết luận về thiệt hại thực tế, số khách bị ảnh hưởng hay tính toàn vẹn của cụm cũ.

Đầu vào gồm [cảnh báo 26/12](../full-audit/CANH-BAO-THANH-TOAN-2026-12-26.md), [11 truy vấn cảnh báo](../full-audit/payment-warning-check.sql) và [biên bản hai P0 ngày 22/12](../nghiem-thu-hai-p0-2026-12-22.md). Đánh giá theo từng nguyên nhân gốc. Các biểu hiện, kịch bản đua và mã cảnh báo có thể trùng nhau.

| Phạm vi | Điểm kiểm soát | Khi chưa xác định được kết quả |
|---|---|---|
| Ngân hàng | Khóa tài khoản, biên lai, phân bổ và ví. Đối chiếu nguồn, mã, chiều, số tiền | Giữ báo cáo và ngăn sử dụng, tra sao kê |
| USDT | Đối chiếu lịch sử giả lập, khóa mã, kiểm tra đơn và ví trên mọi bot | Xác minh người gửi, duyệt độc lập khi mơ hồ |
| Ví | Số dư và bút toán cùng giao dịch PostgreSQL, chặn replay | Khóa chốt sổ nếu đứt chuỗi hoặc thiếu đầu kỳ |
| Giao hàng | Kiểm lại thanh toán, phiếu hoàn, tình trạng cấp kho và lệnh gửi | Kiểm tra lần gửi cũ và bằng chứng bên ngoài trước khi gửi lại |
| Nhà cung cấp | Lưu khóa yêu cầu, trạng thái và hàng đã nhận | Chỉ tra cứu khi chưa rõ lần trừ tiền cũ |
| Hoàn | Tách đảo trạng thái đơn, giữ phần tiền, duyệt và chứng từ chi | Không coi phiếu yêu cầu là khoản đã trả |
| Chốt ngày | Kỳ Việt Nam, phiên bản xem trước, khóa theo bot, dữ liệu đã chốt bất biến | Điều chỉnh thu muộn có hai người xác nhận ở kỳ mở |

## Cách đọc số liệu

- Tiền ngân hàng vào trừ chi hoàn được giải thích bởi thay đổi tiền đã phân bổ, tiền giữ và tiền nạp ví. Thu điều chỉnh kỳ cũ được trình bày riêng để so đúng sao kê hiện tại.
- Doanh thu gộp dùng giá trị đơn đã giao và đơn đối tác hoàn thành, loại MANUAL_DEV. Giảm trừ theo khoản hoàn của đơn từng giao, dùng giá trị VND gốc cho USDT. Không cộng tiền nạp lần thứ hai. Chi phí mua nguồn theo ngày gửi yêu cầu với trạng thái ACQUIRED hoặc REVIEW, thiếu giá vốn thì chặn chốt. Đây chưa phải số lợi nhuận hay xác nhận quyết toán từ nhà cung cấp.
- Tồn kho là ảnh tại lúc kiểm tra hoặc chốt. Hàng xuất trong ngày dựa vào sold_at. Tổng số dư hiện tại khác số cuối ngày khi ví đã phát sinh thêm sau ngày xem. Dashboard có phạm vi khác, không dùng để ký xác nhận sao kê.
- Dữ liệu lịch sử thiếu bằng chứng cần kiểm tra riêng. Không dựng các bút toán ngược thời gian, không bù trừ tự động, không tái dựng tồn kho quá khứ chỉ từ bộ đếm hiện tại.

Xem [sổ lỗi](CRITICAL_ISSUES.md), [thanh toán](PAYMENT_FIXES.md), [ví](WALLET_LEDGER.md), [hoàn](REFUND_REVIEW.md), [bảo mật](SECURITY_REVIEW.md), [cảnh báo](ALERT_SYSTEM.md), [kiểm thử](TEST_RESULTS.md), [danh sách tệp](CHANGED_FILES.md) và [quyết định phát hành](FINAL_RELEASE_DECISION.md).
