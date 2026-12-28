# Sổ giao dịch ví

## Mô hình

`apps/api/prisma/schema.prisma` và `add-wallet-ledger.sql` định nghĩa wallet_ledger. Mỗi dòng có ID, bot, ví người dùng hoặc đối tác, loại, delta_vnd có dấu, before_vnd, after_vnd, liên kết transaction_id, order_id, partner_order_id, refund_id khi có, request_key, actor_id, lý do, chứng từ, created_at UTC và trạng thái POSTED. Bút toán hệ thống cho phép actor_id trống, truy nguyên bằng nguồn và khóa. VND dùng BigInt, USDT dùng Decimal hoặc numeric. Đầu vào JSON dạng số chỉ nhận số nguyên an toàn.

| Nghiệp vụ | Loại | Điểm ghi |
|---|---|---|
| Xác nhận tự động hoặc nạp tay từ biên lai | BANK_DEPOSIT, MANUAL_DEPOSIT | payments.service.ts |
| Nạp từ chứng từ Binance | BINANCE_DEPOSIT | Luồng xác nhận nạp Binance |
| Chi Telegram hoặc API | TELEGRAM_PURCHASE, PARTNER_PURCHASE | orders.service.ts, partner.service.ts |
| Điều chỉnh hoặc tặng | ADJUSTMENT, GIFT | users.service.ts, partner.service.ts |
| Trả lại tiền đã trừ từ ví | WALLET_REFUND | order-refund.ts |
| Tạo mới có số dư khởi tạo | OPENING | Luồng tạo hoặc nhập ví mới |

Thưởng sản phẩm miễn phí dùng đơn REF- giá 0 và kiểm soát xuất kho. Không tạo biến động tiền giả cho việc cấp sản phẩm.

## Tính toàn vẹn

- Khóa ví hoặc cập nhật có điều kiện. Trong cùng transaction, postWallet đối chiếu số dư thực vừa ghi. Nếu không chèn được đúng một bút toán thì hủy toàn bộ thay đổi. Chuỗi trước cộng biến động bằng sau, không chấp nhận số âm hoặc bút toán 0.
- Khóa duy nhất theo bot và request_key, theo biên lai nạp, đơn mua và phiếu hoàn tương ứng. Dùng lại mã với nội dung khác bị từ chối. Không tạo UUID mới khi người dùng chỉ đang thử lại yêu cầu cũ.
- Ví đối tác đã liên kết dùng chung bot_user_id. Ví độc lập tính theo partner_id. Không cộng số dư cũ của ví liên kết lần thứ hai. Sổ riêng đối tác được giữ phục vụ tương thích.
- Bảng bằng chứng chặn UPDATE, DELETE, TRUNCATE. Sửa sai bằng bút toán đối ứng có lý do và hồ sơ phê duyệt. Chặn xóa bot có lịch sử kể cả khi số dư đã về 0. Người có quyền quản trị DB vẫn cần được giám sát riêng.

## Đối chiếu ngày

**Cuối kỳ = đầu kỳ + nạp + điều chỉnh tăng và tặng + hoàn thực vào ví − mua Telegram và API − điều chỉnh giảm.**

walletPeriod dùng khoảng nửa mở theo UTC tương ứng ngày Việt Nam. Số đầu kỳ lấy từ chứng nhận đủ điều kiện và các thay đổi trước kỳ. OPENING phát sinh khi tạo mới trong ngày được tính ở phần tăng. So số dư hiện tại với toàn bộ chuỗi đến hiện tại. Kiểm tra từng ví trước khi cộng, hai chênh lệch trái dấu không triệt tiêu được lỗi. Không chốt khi mismatchCount hoặc unverifiedCount lớn hơn 0.

## Xác nhận số cũ

1. Dừng ghi, lưu tổng và danh sách số dư ở thời điểm cắt, đối chiếu backup, sao kê, nạp, mua, hoàn và điều chỉnh. Ghi mã hồ sơ, thời điểm kèm múi giờ và hai người ký.
2. Trên bản sao đã xác minh, dùng `apps/api/prisma/verify-wallet-opening.sql` với vai trò bảo trì. wallet_id là ID dương của bot_users hoặc đối số âm của partner_accounts độc lập. Không dùng Telegram ID.
3. Truyền expected_database, expected_port, expected_directory, bot_id, wallet_id, amount_vnd, effective_at, owner_id, reviewer_id và evidence. Tệp tự mở giao dịch. Phải có OWNER và một OWNER hoặc ACCOUNTANT khác đang hoạt động, cùng bot.
4. Xác nhận một dòng wallet_openings và không tăng số dư. Nếu có bút toán trước thời điểm hiệu lực, kỳ đã chốt, lệch số dư hoặc thiếu chữ ký thì dừng. Không dùng quyền runtime để tự xác nhận hay điền lịch sử còn thiếu.

Kiểm tra trên database trống đã cài schema với ví giả 50.000đ tạo đúng một chứng nhận 50.000đ. Đây chỉ là kiểm tra quy trình. Chưa có xác nhận đầu kỳ của dữ liệu thật.
