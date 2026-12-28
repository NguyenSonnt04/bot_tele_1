# Checklist trước khi mở nhận tiền

Dấu đã đánh chỉ áp dụng cho dữ liệu giả. Tất cả mục vận hành cần biên bản, người phụ trách và thời điểm xác nhận.

## Đã kiểm tra trong môi trường riêng

- [x] Cụm mới, tài khoản thử riêng, xác minh đích, khóa kết nối bên ngoài khi chạy kiểm thử.
- [x] Build theo lockfile, kiểm tra schema, 422 test và smoke API đóng gói.
- [x] Cài mới, nâng cấp trên bản nền, chạy lại DDL, thử ACL, ràng buộc, đầu kỳ và restore thử.
- [x] Đối chiếu phân bổ, sổ ví, hóa đơn USDT, hoàn chéo ngày, thu muộn, kho và tình huống dừng tiến trình.
- [x] Kiểm giao diện quản trị trên ba kích thước bằng API chạy thật ở môi trường thử.

## Điều kiện chặn phát hành

- [ ] Chủ dữ liệu và DBA đóng O01 bằng biên bản tác động dữ liệu, đối chiếu trước và sau phiên cũ.
- [ ] An ninh đóng O02 bằng bằng chứng kiểm soát log, thu hồi, chuyển đổi bí mật, kiểm tra mã hóa lại và khôi phục.
- [ ] Kế toán và người quản lý tích hợp đóng F04 cho từng tài khoản nhận, đối chiếu BIN, số tài khoản, cơ chế xác thực, mẫu webhook và polling đã che dữ liệu. Giữ tắt kênh chưa đủ bằng chứng.
- [ ] Vận hành thiết lập giám sát độc lập A02, quy trình phát lại sau gián đoạn và tiếp nhận khiếu nại quá cửa sổ 15 ngày.
- [ ] Chốt quy trình xác minh người gửi Binance, xác nhận chi ra, hoàn gộp và xử lý chứng từ chi hoặc USDT xuất hiện sau ngày đã chốt.
- [ ] Rà vai trò, tài khoản đặc quyền, thu hồi phiên và khóa không cần thiết. Tách role DDL, runtime, kiểm tra và sao lưu.
- [ ] Đo tải trên bản sao đã làm sạch, đặc biệt truy vấn cảnh báo, đối soát nhiều ngày, tạo index và thời gian giữ khóa. Đặt giới hạn dừng.
- [ ] Thử khôi phục bản sao của đúng phiên bản mục tiêu, ghi RTO/RPO, kiểm tra WAL, khóa và khả năng đối chiếu sau phục hồi.

## Trong cửa sổ thay đổi được phê duyệt

- [ ] Dừng toàn bộ writer cũ. Lưu mốc, tổng theo bot, backup và ACL. Kiểm tra đích trước từng thay đổi theo [kế hoạch migration](DATABASE_MIGRATION.md).
- [ ] DBA kiểm DDL, chỉ mục, trigger, quyền, số dư âm và xác nhận đầu kỳ từng ví. Kiểm tra riêng các ví liên kết, lịch sử trùng, giao hàng không rõ kết quả và EXCEPTION.
- [ ] Cài đồng bộ API, Web và worker khi còn chặn tiền thật. Xác nhận readiness, đối chiếu sao kê, tiền giữ, ví, khoản hoàn, tồn và hàng đã xuất. Không cho phép bỏ qua chênh lệch.
- [ ] Chọn nơi nhận cảnh báo do admin kiểm soát, giới hạn thông tin và kiểm tra quy trình trực. Có phương án phát hiện scheduler hoặc worker ngừng hoạt động.
- [ ] Có quyết định GO bằng văn bản, phân công người dừng hệ thống và xác nhận [rollback](ROLLBACK_PLAN.md). Chỉ sau phê duyệt mới mở từng bot, theo dõi kỳ đầu và dừng ngay nếu có dấu hiệu P0.

Không có bước triển khai thực tế nào được thực hiện trong phiên này.
