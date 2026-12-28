# Cảnh báo hệ thống

Mở **Cảnh báo hệ thống** trong Web Admin, chọn đúng bot. OWNER, ACCOUNTANT và SUPER ADMIN đang hoạt động có thể truy cập theo phạm vi quyền. API `GET /api/admin/financial-alerts?bot_id=N` đọc trong snapshot nhất quán, không cache. POST cùng đường dẫn ghi xử lý. Không có thao tác trừ ví, xóa log hay tự duyệt hoàn từ màn hình này.

## 20 quy tắc

| Mức | Mã | Diễn giải |
|---|---|---|
| P0 | RECEIPT_OVERUSED, REFUND_OVER | Vượt giá trị thu, dùng chung ví và phân bổ, hoàn vượt phần tiền hoặc xung đột ví |
| P0 | DOUBLE_CREDIT | Điều chỉnh tăng cùng ví hoặc nội dung NAP gần khoản thu, cần xem chứng từ |
| P0 | NEGATIVE, LEDGER_DRIFT | Số dư âm, không khớp dòng cuối hoặc chuỗi số dư bị đứt |
| P0 | BINANCE_CLAIM, DELIVERY_PROOF | Mã nhận bị nhiều bên khai hoặc đơn đã giao thiếu bằng chứng |
| P1 | WRONG_DESTINATION, BANK_HOLD | Đích cần kiểm tra, báo cáo ngân hàng bị giữ |
| P1 | PAID_WAITING, UNASSIGNED, DEPOSIT_WAITING, LATE | Đủ tiền chưa giao, còn tiền chưa phân bổ, nạp chưa cộng, đến muộn hoặc vắng trong kỳ cũ |
| P1 | STOCK, SUPPLIER, WORKER | Lệch bộ đếm, mua nguồn cần rà soát, job lỗi hoặc treo |
| P1 | SOURCE_ERROR, REPEATED_EDIT | Lỗi polling gần đây, cùng người sửa cùng ví từ ba lần trong một giờ |
| P2 | SOURCE_IDLE, OPENING | Kênh im lặng hoặc chưa xác minh số đầu kỳ |

Mốc mặc định gồm 5 phút cho khoản thu chưa xử lý, 10 phút cho nhiều tác vụ chậm, 1 giờ cho lỗi polling gần đây và 24 giờ cho kênh im lặng. Một số trường hợp EXCEPTION, FAILED hoặc REVIEW hiển thị ngay. Kênh ít giao dịch cũng có thể báo im lặng. **OK** chỉ áp dụng khi chạy kiểm tra thành công và không phát hiện dấu hiệu ở phạm vi đã chọn. Không cộng các số tiền cảnh báo thành thiệt hại vì một khoản có thể có nhiều cờ.

## Xử lý

1. Đọc mã, thời điểm, tham chiếu đơn, giao dịch, ví, sản phẩm hoặc job, số tiền nếu có, nguyên nhân và hướng xử lý. Với P0, tạm ngừng thao tác có thể làm tăng thiệt hại và bảo toàn chứng cứ.
2. Đặt INVESTIGATING, REVIEWED hoặc OPEN và ghi caseRef ngắn. Khóa theo bot và mã, kiểm tra phiên bản của sự kiện xử lý gần nhất. Khi hai người gửi cùng phiên bản, chỉ một thành công. Người còn lại tải lại.
3. FINANCIAL_ALERT_ACTION lưu lịch sử người thao tác, thời gian và tham chiếu. REVIEWED không ẩn bất thường vẫn còn. Mục hết lỗi có nhật ký được chuyển sang phần lịch sử. Sự kiện giữ từ audit có thể vẫn hiện để truy nguyên dù đã đánh giá.
4. Chỉ bật financialAlerts cho nơi nhận Telegram đã kiểm tra. Mặc định tắt. Scheduler quét bot hoạt động mỗi 10 phút, xếp SHOP_NOTICE chỉ kèm số lượng P0 và P1, kiểm cấu hình khi gửi. Tối đa một đợt mỗi bot mỗi giờ, không lặp cùng tập mã và đối tượng trong 24 giờ. Việc đổi số tiền trên cùng đối tượng có thể không đổi dấu băm. Kiểm tra trực tiếp Web khi có sự cố.

Kiểm thử dùng người nhận giả và đọc outbox. Không gửi Telegram thật. Với hệ thống lớn cần đo độ trễ, lịch quét, truy vấn lịch sử và kiểm tra riêng khả năng nhận thông báo của nơi nhận được phép.
