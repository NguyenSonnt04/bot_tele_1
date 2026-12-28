# Hiệu năng và độ tin cậy

Đo trên Windows x64, PostgreSQL 17 loopback, UTF-8 locale C. Mẫu tổng hợp không đại diện phân bố vận hành.

| Tra mã chi trên 200.000 dòng tạm | Lượt 1 | Lượt 2 | Lượt 3 |
|---|---:|---:|---:|
| Quét tuần tự, ms | 61,408 | 58,050 | 56,702 |
| Bitmap Index Scan, ms | 0,146 | 0,054 | 0,034 |

Tạo bảng tạm với transaction_id, order_id, bank_ref_code dạng FT-1 đến FT-200000 và status COMPLETED. ANALYZE, EXPLAIN ANALYZE truy vấn một mã FT-185009 theo upper(btrim(bank_ref_code)) và status khác REJECTED. Lặp ba lần trước và sau khi tạo index biểu thức có cùng điều kiện, rồi ROLLBACK. Thời gian là Execution Time, không gồm mạng, chi phí ghi index hoặc xử lý API.

- Đã bỏ hai truy vấn theo từng đơn khi xét phiếu bằng groupBy phân bổ và một lần đọc audit. Có index theo transaction_id, order_id, mã chi chuẩn hóa và requestId trong audit. Đối soát đọc từng lô 500, test vượt một lô với số tiền lớn hơn giới hạn an toàn của Number. Chốt dùng giới hạn 30 giây, xử lý phiếu 15 giây. Không tự phát lại khoản chi khi có lỗi tranh chấp.
- Lịch sử mẫu tin giới hạn 20 bản trả về. Font Inter đóng gói tại web, tránh phụ thuộc tài nguyên Google khi khởi động. Kiểm tra kho dùng truy vấn nhóm. Truy vấn chốt vẫn phải đọc các biên lai thuộc kỳ và lịch sử liên quan, giữ các bảng tra cứu trong bộ nhớ. Cần đo trên bot lớn trước khi mở rộng.
- Chưa đo tải dài hạn, p95/p99, worker nhiều replica, tốc độ giới hạn thực của Telegram và dung lượng WAL. Khi lập ngân sách kết nối, cộng pool của mọi API, worker, tác vụ DB và phần dự phòng DBA. Đặt connection_limit theo max_connections thực tế, theo dõi hàng chờ pool, khóa, deadlock, RSS, tốc độ outbox và trạng thái REVIEW hoặc FAILED. Không chọn số replica hoặc pool cố định khi chưa có tải và tài nguyên máy đích.
