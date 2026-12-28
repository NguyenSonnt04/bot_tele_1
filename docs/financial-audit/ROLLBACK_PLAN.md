# Kế hoạch dừng và quay lui

**Kích hoạt** khi thấy ghi có trùng, sai người nhận, cấp trùng, thiếu bút toán, sai chốt kỳ, thiếu trigger hoặc quyền quá rộng, sai lệch sau nâng cấp hay không khôi phục được chứng cứ.

## Cô lập trước

1. Người phụ trách sự cố ghi thời điểm UTC và giờ Việt Nam, bot, bản dựng, mốc giao dịch, kỳ đang mở và mã sự cố. Không chép token hoặc payload thô vào ghi chú.
2. Ngừng phát hành QR, tạm dừng ghi có tự động, ngừng writer ví, worker mua/giao, duyệt hoàn và chốt. Giữ đầu vào có khả năng phát lại hoặc lưu bằng chứng an toàn bên ngoài. Không trả thành công cho webhook chưa được lưu bền vững.
3. Kiểm tra đúng host, database, cổng và data_directory. Chụp backup sau lỗi cùng WAL, lịch sử deploy, audit, outbox và danh sách yêu cầu có kết quả không rõ. Khóa quyền truy cập bằng chứng.

## Chọn đường phục hồi

| Thời điểm | Hành động |
|---|---|
| DDL chưa commit | Rollback giao dịch và so schema, quyền, số dòng với mốc ban đầu. Xác minh riêng index tạo ngoài transaction |
| Đã commit, chưa có ghi mới | Để nguyên bảng bổ sung, giữ chế độ bảo trì. Chỉ chạy lại bản cũ khi đã chứng minh tương thích quyền và không có writer nào bỏ qua sổ. Nếu chưa chứng minh được, giữ hệ thống ở chế độ chỉ đọc |
| Đã ghi tiền, xuất hàng hoặc liên hệ nhà cung cấp | Ưu tiên bản sửa tương thích sổ hiện có. Phục hồi bản sao trước lỗi vào đích trống riêng, đối chiếu thay đổi sau mốc và các lần chi hoặc giao ngoài DB. Không mở writer cũ trên sổ mới |
| Sự cố khóa hoặc mất dữ liệu | Chủ dữ liệu và an ninh phê duyệt mốc phục hồi, bộ khóa và quá trình chuyển đổi. Thử PITR trên bản sao khi có WAL, kiểm tra dữ liệu mã hóa và hash trước khi cân nhắc chuyển đích |

## Điều kiện thoát

- DBA xác nhận đối chiếu schema, index, ACL, trigger và tính đọc được của backup. Không DROP sổ, không tắt trigger, không reset sequence, không khôi phục đè bản gốc.
- Kế toán đối chiếu từng biên lai, khoản chi, bút toán, đơn đã giao, thay đổi kho và hàng đợi từ mốc backup đến lúc dừng. Các nghiệp vụ ngoài DB phải có xác nhận riêng. Không tự gửi lại, đặt mua lại hoặc thu hồi tiền khách.
- Kiểm tra bất biến của từng kỳ đã ký, công thức ví và số dư thực. Thử lại yêu cầu đã xử lý để xác minh không lặp. Mọi bút toán sửa sai cần bằng chứng và người chịu trách nhiệm.
- Chủ dữ liệu, kế toán, an ninh và người phụ trách phát hành ghi quyết định mở lại. Ghi thời gian phục hồi và mức dữ liệu có thể mất đã đo. Chưa có số RTO/RPO vận hành được xác nhận từ bài thử này.
