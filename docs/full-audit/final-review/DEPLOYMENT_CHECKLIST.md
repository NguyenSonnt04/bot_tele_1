# Điều kiện trước phát hành

**Trạng thái hiện tại là NO-GO.** Đây là danh sách để chủ hệ thống phê duyệt, không phải lệnh tự triển khai.

## Đã kiểm trên bản thử

- [x] Tách cấu hình và DB thử khỏi dữ liệu vận hành. Kiểm schema, trigger, quyền, gói API, khóa phiên và số dư giả.
- [x] Có hồi quy HTTP cho chứng từ, phân quyền, chốt kỳ, ticket và khôi phục mẫu. Giữ báo cáo và [bằng chứng thử](TEST_RESULTS.md).
- [x] Có [quy trình migration](DATABASE_MIGRATION.md), [quay lui](ROLLBACK_PLAN.md), CI và bộ smoke có thể lặp trên dữ liệu giả.

## Phải xác nhận trên đích được phép

- [ ] Chủ dữ liệu và quản trị ký đóng riêng O1 và O2 theo [checklist bảo mật](SECURITY_REPORT.md). Có ID biên bản, thời điểm, người chịu trách nhiệm và kết quả đối chiếu.
- [ ] Kế toán duyệt quy tắc hoàn trọn từng phần, chứng từ dùng chung, ngày hạch toán, xử lý tiền đến muộn, quy trình hai người và đối chiếu sao kê từng tài khoản. Chốt cách xử lý các dòng đã sai từ trước.
- [ ] Đóng băng bản nguồn gồm cả tệp mới, duyệt diff, chạy CI trên checkout đầy đủ, kiểm npm audit, nền tảng và checksum của chính artifact triển khai. Không chuyển node_modules của máy phát triển sang máy chủ.
- [ ] Dựng staging đúng hệ điều hành và ABI. Kiểm quyền DB bằng login runtime, dừng nếu thiếu trigger, CHECK, cột hoặc quyền. Kiểm dung lượng, RPO/RTO, backup riêng cho dữ liệu, khóa và banner. Diễn tập phục hồi và quay lui không phát lại giao dịch chưa rõ.
- [ ] HTTPS, origin cụ thể, proxy giữ raw body, IP tin cậy, giới hạn tốc độ dùng chung, CSP, che nhật ký, quản lý bí mật, đồng hồ và cảnh báo đều có người phụ trách. Đánh giá lưu JWT trong localStorage, phạm vi tài liệu Partner API và chính sách tải tệp.
- [ ] Xác minh client nạp đối tác gửi requestId, client ticket mới giữ mã khi retry, client quản trị gửi boolean JSON. Kiểm thử tương thích với sandbox được cho phép cho SePay, VietQR, Binance, đối tác, nhà cung cấp và Telegram.
- [ ] Chạy thử tải và mất tiến trình đủ thời lượng. Chỉ dùng một nhóm worker khi chưa chứng minh đa replica. Xác định người nhận cảnh báo cho sai số dư, hàng chờ, FAILED, REVIEW, 503 và lệch giờ.
- [ ] Cửa sổ bảo trì, phương án giữ sự kiện, người phê duyệt mở lưu lượng và điều kiện dừng đã được thống nhất. Không bỏ qua quyết định NO-GO vì test xanh.
